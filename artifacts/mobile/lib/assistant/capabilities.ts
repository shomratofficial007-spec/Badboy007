import { requestOwnerJson } from "./ownerJsonRequest";

/**
 * Mobile client for the Universal Capability Layer.
 * Labels are honest: a Synthesized skill is never presented as a real MCP.
 */
export type CapabilitySourceType = "connected" | "adapter" | "synthesized";

export const CAPABILITY_SOURCE_LABELS: Record<CapabilitySourceType, string> = {
  connected: "Connected (আসল MCP)",
  adapter: "Adapter",
  synthesized: "Synthesized (Badboy-র বানানো সমতুল্য)",
};

export interface CapabilitySpecStep {
  tool: string;
  args?: Record<string, unknown>;
}

export interface CapabilityInputSpec {
  name: string;
  type: "string" | "number" | "boolean";
  required: boolean;
}

export interface CapabilityToolInfo {
  name: string;
  description?: string;
}

export interface CapabilitySpec {
  steps?: CapabilitySpecStep[];
  inputs?: CapabilityInputSpec[];
  tools?: CapabilityToolInfo[];
  endpoint?: string;
}

export interface CapabilityRecord {
  id: string;
  name: string;
  sourceType: CapabilitySourceType;
  label: string;
  status: string;
  createdAt: string;
  lastUsedAt: string | null;
  spec: CapabilitySpec | null;
}

type Requester = <T>(path: string, method: "GET" | "POST" | "DELETE", body?: Record<string, unknown>) => Promise<T>;

export interface ResolveIntentOptions {
  mcpEndpoint?: string;
  openApiUrl?: string;
}

export interface RunCapabilityOptions {
  mcpTool?: string;
  /** Tool arguments for a connected MCP tool (never persisted server-side). */
  mcpArguments?: Record<string, unknown>;
}

/** Hard cap mirroring the Worker so an oversized argument blob is rejected early. */
export const MAX_MCP_ARGUMENTS_BYTES = 16_384;

/** UTF-8 byte length without relying on TextEncoder (missing on some Android 7 runtimes). */
function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) { bytes += 4; index += 1; }
    else bytes += 3;
  }
  return bytes;
}

/**
 * Parse the JSON arguments typed in the connected-tool run form. Empty input
 * means "no arguments"; anything that is not a plain JSON object is rejected
 * with a Bangla message before a network call is made.
 */
export function parseMcpArguments(text: string): Record<string, unknown> {
  const raw = text.trim();
  if (!raw) return {};
  if (utf8ByteLength(raw) > MAX_MCP_ARGUMENTS_BYTES) {
    throw new Error(`Arguments ${MAX_MCP_ARGUMENTS_BYTES} বাইটের বেশি হতে পারবে না।`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Arguments বৈধ JSON হতে হবে।");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Arguments একটি JSON object ({...}) হতে হবে।");
  }
  return parsed as Record<string, unknown>;
}

export function createCapabilityClient(request: Requester = requestOwnerJson as Requester) {
  return {
    async list(): Promise<CapabilityRecord[]> {
      const res = await request<{ capabilities: CapabilityRecord[] }>("/capabilities", "GET");
      return Array.isArray(res.capabilities) ? res.capabilities : [];
    },
    async resolveIntent(text: string, opts: ResolveIntentOptions = {}): Promise<{ sourceType: CapabilitySourceType; label: string; capability: CapabilityRecord }> {
      return request("/capabilities/intent", "POST", {
        text,
        ...(opts.mcpEndpoint ? { mcpEndpoint: opts.mcpEndpoint } : {}),
        ...(opts.openApiUrl ? { openApiUrl: opts.openApiUrl } : {}),
      });
    },
    async run(id: string, inputs: Record<string, unknown>, approved = false, opts: RunCapabilityOptions = {}): Promise<unknown> {
      return request(`/capabilities/${id}/run`, "POST", {
        inputs,
        approved,
        ...(opts.mcpTool ? { mcpTool: opts.mcpTool } : {}),
        ...(opts.mcpArguments ? { mcpArguments: opts.mcpArguments } : {}),
      });
    },
    async remove(id: string): Promise<void> {
      await request(`/capabilities/${id}`, "DELETE");
    },
  };
}

export const capabilityClient = createCapabilityClient();

/** Mirrors the server approval rule: any non-GET/HEAD fetch step needs Owner confirmation. */
export function capabilityRequiresApproval(capability: CapabilityRecord): boolean {
  // Connected MCP tool calls are always confirmed by the Owner in the app;
  // the server independently classifies each tool name.
  if (capability.sourceType === "connected") return true;
  const steps = capability.spec?.steps ?? [];
  return steps.some((step) => {
    const method = typeof step.args?.method === "string" ? step.args.method.toUpperCase() : "GET";
    return (step.tool === "guarded_http_fetch" || step.tool === "read_public_docs") && method !== "GET" && method !== "HEAD";
  });
}

/**
 * Convert the text entered in the run form into typed inputs matching the
 * capability's declared input list. Optional inputs left blank are omitted.
 */
export function buildCapabilityInputs(
  capability: CapabilityRecord,
  values: Record<string, string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const input of capability.spec?.inputs ?? []) {
    const raw = (values[input.name] ?? "").trim();
    if (!raw) {
      if (input.required) throw new Error(`${input.name} আবশ্যক।`);
      continue;
    }
    if (input.type === "number") {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) throw new Error(`${input.name} একটি সংখ্যা হতে হবে।`);
      out[input.name] = parsed;
    } else if (input.type === "boolean") {
      const lowered = raw.toLowerCase();
      if (!["true", "false", "1", "0", "yes", "no"].includes(lowered)) {
        throw new Error(`${input.name} true অথবা false হতে হবে।`);
      }
      out[input.name] = lowered === "true" || lowered === "1" || lowered === "yes";
    } else {
      out[input.name] = raw;
    }
  }
  return out;
}

/** Android 7 / API 24 is the floor for the whole app (see CONTRIBUTING.md). */
export const MIN_CAPABILITY_SDK_INT = 24;

/**
 * Android SDK_INT gate. On Android, React Native's `Platform.Version` IS the
 * device's `Build.VERSION.SDK_INT` value, so the screen passes
 * `Platform.Version` as `sdkInt` (e.g. in capabilities.tsx:
 * `supportsCapabilitiesScreen(Platform.OS, Platform.Version)`).
 * Below API 24 — or when the value is unknown/unparseable — the screen shows
 * a graceful fallback instead of breaking. Non-Android platforms unaffected.
 */
export function supportsCapabilitiesScreen(os: string, sdkInt: number | string | undefined): boolean {
  if (os !== "android") return true;
  const version = typeof sdkInt === "number" ? sdkInt : Number.parseInt(String(sdkInt ?? ""), 10);
  return Number.isFinite(version) && version >= MIN_CAPABILITY_SDK_INT;
}
