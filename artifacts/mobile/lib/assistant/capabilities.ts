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

export type CapabilityRisk = "read_only" | "side_effect" | "high_privilege";
export interface CapabilityCategory {
  id: string;
  name: string;
  nameBn: string;
  description: string;
  descriptionBn: string;
  preferredSource: CapabilitySourceType;
  allowedSources: CapabilitySourceType[];
  risk: CapabilityRisk;
  requiresApproval: boolean;
  suggestedTools: Array<{ name: string; sideEffecting: boolean; description?: string }>;
  configHints: string[];
  notes?: string;
}

export interface CapabilitySpecStep {
  tool: string;
  args?: Record<string, unknown>;
}

export interface CapabilityInputSpec {
  name: string;
  type: "string" | "number" | "boolean";
  required: boolean;
  /** Preserved OpenAPI numeric format (e.g. int32 / int64) for precision checks. */
  format?: string;
}

export interface CapabilityToolInfo {
  name: string;
  description?: string;
}

export interface CapabilityOperationSpec {
  id: string;
  label?: string;
  method: string;
  target: string;
  inputs?: CapabilityInputSpec[];
  steps?: CapabilitySpecStep[];
}

export interface CapabilitySpec {
  steps?: CapabilitySpecStep[];
  inputs?: CapabilityInputSpec[];
  tools?: CapabilityToolInfo[];
  endpoint?: string;
  operations?: CapabilityOperationSpec[];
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
  /** Per-request MCP provider bearer token. Never persisted in the capability spec. */
  authToken?: string;
}

export interface RunCapabilityOptions {
  mcpTool?: string;
  /** Tool arguments for a connected MCP tool (never persisted server-side). */
  mcpArguments?: Record<string, unknown>;
  /** Per-request MCP provider bearer token. Never persisted. */
  authToken?: string;
}

/** Max UTF-8 byte size for MCP tool arguments JSON. */
export const MAX_MCP_ARGUMENTS_BYTES = 16_384;

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

/** Parse MCP tool arguments JSON entered in the run form. */
export function parseMcpArguments(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (utf8ByteLength(trimmed) > MAX_MCP_ARGUMENTS_BYTES) {
    throw new Error("MCP arguments exceed the size limit.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("MCP arguments must be valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("MCP arguments must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

function createCapabilityClient(requestFn: Requester = requestOwnerJson as Requester) {
  const request = requestFn;
  return {
    async list(): Promise<CapabilityRecord[]> {
      const res = await request<{ capabilities: CapabilityRecord[] }>("/capabilities", "GET");
      return Array.isArray(res.capabilities) ? res.capabilities : [];
    },
    async listCatalog(): Promise<CapabilityCategory[]> {
      const res = await request<{ categories: CapabilityCategory[] }>("/capabilities/catalog", "GET");
      return Array.isArray(res.categories) ? res.categories : [];
    },
    async resolveIntent(text: string, options: ResolveIntentOptions = {}): Promise<{ capability: CapabilityRecord; sourceType: CapabilitySourceType; label: string }> {
      const body: Record<string, unknown> = { text };
      if (options.mcpEndpoint) body.mcpEndpoint = options.mcpEndpoint;
      if (options.openApiUrl) body.openApiUrl = options.openApiUrl;
      if (options.authToken) body.authToken = options.authToken;
      return request("/capabilities/intent", "POST", body);
    },
    async run(
      id: string,
      inputs: Record<string, unknown>,
      approved: boolean,
      options: RunCapabilityOptions & { operation?: string } = {},
    ): Promise<{ label: string; sourceType: CapabilitySourceType; outputs: unknown }> {
      const body: Record<string, unknown> = { inputs, approved };
      if (options.mcpTool) body.mcpTool = options.mcpTool;
      if (options.mcpArguments) body.mcpArguments = options.mcpArguments;
      if (options.authToken) body.authToken = options.authToken;
      if (options.operation) body.operation = options.operation;
      return request(`/capabilities/${encodeURIComponent(id)}/run`, "POST", body);
    },
    async remove(id: string): Promise<void> {
      await request(`/capabilities/${encodeURIComponent(id)}`, "DELETE");
    },
  };
}

export const capabilityClient = createCapabilityClient();

function stepsRequireApproval(steps: CapabilitySpecStep[]): boolean {
  return steps.some((step) => {
    const method = typeof step.args?.method === "string" ? step.args.method.toUpperCase() : "GET";
    return (step.tool === "guarded_http_fetch" || step.tool === "read_public_docs") && method !== "GET" && method !== "HEAD";
  });
}

/** Find the OpenAPI operation a run targets (adapter capabilities only). */
export function capabilityOperation(
  capability: CapabilityRecord,
  operationId: string,
): CapabilityOperationSpec | undefined {
  return (capability.spec?.operations ?? []).find((operation) => operation.id === operationId);
}

/** Mirrors the server approval rule for the selected operation (or the whole legacy spec). */
export function capabilityRequiresApproval(capability: CapabilityRecord, operationId?: string): boolean {
  // Connected MCP tool calls are always confirmed by the Owner in the app;
  // the server independently classifies each tool name.
  if (capability.sourceType === "connected") return true;
  const operations = capability.spec?.operations ?? [];
  if (operationId) {
    const operation = operations.find((op) => op.id === operationId);
    // An unknown selection is never treated as safely read-only.
    return operation ? stepsRequireApproval(operation.steps ?? []) : true;
  }
  if (operations.length > 0) return operations.some((operation) => stepsRequireApproval(operation.steps ?? []));
  return stepsRequireApproval(capability.spec?.steps ?? []);
}

/** Declared inputs for the selected operation, or the legacy top-level inputs. */
export function capabilityInputsFor(capability: CapabilityRecord, operationId?: string): CapabilityInputSpec[] {
  const operations = capability.spec?.operations ?? [];
  if (operations.length > 0) {
    if (!operationId) return [];
    const operation = operations.find((op) => op.id === operationId);
    return operation?.inputs ?? [];
  }
  return capability.spec?.inputs ?? [];
}

function isIntegerInputFormat(format: string | undefined): boolean {
  return typeof format === "string" && /^u?int(8|16|32|64)$/.test(format.toLowerCase());
}

/**
 * Convert the text entered in the run form into typed inputs matching the
 * selected operation's (or legacy spec's) declared input list. Optional
 * inputs left blank are omitted.
 */
export function buildCapabilityInputs(
  capability: CapabilityRecord,
  values: Record<string, string>,
  operationId?: string,
): Record<string, unknown> {
  const operations = capability.spec?.operations ?? [];
  if (operations.length > 0 && (!operationId || !operations.some((op) => op.id === operationId))) {
    throw new Error("OpenAPI অপারেশন নির্বাচন করুন।");
  }
  const declared = capabilityInputsFor(capability, operationId);
  const out: Record<string, unknown> = {};
  for (const input of declared) {
    const raw = (values[input.name] ?? "").trim();
    if (!raw) {
      if (input.required) throw new Error(`${input.name} আবশ্যক।`);
      continue;
    }
    if (input.type === "number") {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) throw new Error(`${input.name} একটি সংখ্যা হতে হবে।`);
      if (isIntegerInputFormat(input.format)) {
        if (!/^-?\d+$/.test(raw)) {
          throw new Error(
            `Invalid integer for field "${input.name}": "${raw}". Use digits only.`,
          );
        }
        if (!Number.isSafeInteger(parsed)) {
          throw new Error(
            `Integer too large for safe JSON number (${input.name}). Max ±9007199254740991.`,
          );
        }
      }
      out[input.name] = parsed;
    } else if (input.type === "boolean") {
      const lowered = raw.toLowerCase();
      if (lowered === "true" || lowered === "yes" || lowered === "1") {
        out[input.name] = true;
      } else if (lowered === "false" || lowered === "no" || lowered === "0") {
        out[input.name] = false;
      } else {
        throw new Error(
          `Invalid boolean for field "${input.name}": "${raw}". Use true/false/yes/no/1/0.`,
        );
      }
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
