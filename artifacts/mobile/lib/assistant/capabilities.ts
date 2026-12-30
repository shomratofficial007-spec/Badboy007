import { requestOwnerJson } from "./ownerJsonRequest";
import type { InternalSkillJob } from "./internalSkillJobs";

/**
 * Mobile client for the Universal Capability Layer.
 * Labels are honest: a Synthesized skill is never presented as a real MCP.
 */
export type CapabilitySourceType = "internal" | "connected" | "adapter" | "synthesized";

export const CAPABILITY_SOURCE_LABELS: Record<CapabilitySourceType, string> = {
  internal: "Internal (Badboy-র নিজস্ব)",
  connected: "Connected (আসল MCP)",
  adapter: "Adapter",
  synthesized: "Synthesized (Badboy-র বানানো সমতুল্য)",
};

export type CapabilityRisk = "read_only" | "side_effect" | "high_privilege";

export interface CapabilityCategoryTool {
  name: string;
  sideEffecting: boolean;
  description?: string;
}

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
  suggestedTools: CapabilityCategoryTool[];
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
  /** Per-tool maximum character length for internal skill string inputs. */
  maxLength?: number;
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
  /** Internal-skill operations carry server-computed approval/side-effect flags. */
  requiresApproval?: boolean;
  sideEffecting?: boolean;
  description?: string;
}

export interface CapabilitySpec {
  steps?: CapabilitySpecStep[];
  inputs?: CapabilityInputSpec[];
  tools?: CapabilityToolInfo[];
  endpoint?: string;
  operations?: CapabilityOperationSpec[];
  /** Internal-skill capability metadata (skillId, risk, requiresApproval). */
  skillId?: string;
  risk?: CapabilityRisk;
  requiresApproval?: boolean;
}

export interface InternalSkillToolSummary {
  name: string;
  label: string;
  description: string;
  sideEffecting: boolean;
  requiresApproval: boolean;
  inputs: CapabilityInputSpec[];
}

export interface InternalSkillView {
  id: string;
  name: string;
  nameBn: string;
  description: string;
  risk: CapabilityRisk;
  requiresApproval: boolean;
  configured: boolean;
  unconfiguredReason?: string;
  enabled: boolean;
  tools: InternalSkillToolSummary[];
  notes?: string;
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
  /** Per-request MCP provider bearer token. Never persisted in results or logs. */
  authToken?: string;
  /** Selected OpenAPI operation id for adapter capabilities. */
  operation?: string;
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
    async listCatalog(): Promise<CapabilityCategory[]> {
      const res = await request<{ categories: CapabilityCategory[] }>("/capabilities/catalog", "GET");
      return Array.isArray(res.categories) ? res.categories : [];
    },
    async resolveIntent(text: string, opts: ResolveIntentOptions = {}): Promise<{ sourceType: CapabilitySourceType; label: string; capability: CapabilityRecord }> {
      return request("/capabilities/intent", "POST", {
        text,
        ...(opts.mcpEndpoint ? { mcpEndpoint: opts.mcpEndpoint } : {}),
        ...(opts.openApiUrl ? { openApiUrl: opts.openApiUrl } : {}),
        ...(opts.authToken ? { authToken: opts.authToken } : {}),
      });
    },
    async run(id: string, inputs: Record<string, unknown>, approved = false, opts: RunCapabilityOptions = {}): Promise<unknown> {
      return request(`/capabilities/${id}/run`, "POST", {
        inputs,
        approved,
        ...(opts.mcpTool ? { mcpTool: opts.mcpTool } : {}),
        ...(opts.mcpArguments ? { mcpArguments: opts.mcpArguments } : {}),
        ...(opts.authToken ? { authToken: opts.authToken } : {}),
        ...(opts.operation ? { operation: opts.operation } : {}),
      });
    },
    async remove(id: string): Promise<void> {
      await request(`/capabilities/${id}`, "DELETE");
    },
    async listInternalSkills(): Promise<InternalSkillView[]> {
      const res = await request<{ skills: InternalSkillView[] }>("/capabilities/internal-skills", "GET");
      return Array.isArray(res.skills) ? res.skills : [];
    },
    async toggleInternalSkill(id: string, enabled: boolean): Promise<InternalSkillView> {
      const res = await request<{ skill: InternalSkillView }>(
        `/capabilities/internal-skills/${encodeURIComponent(id)}/toggle`,
        "POST",
        { enabled },
      );
      return res.skill;
    },
    async getInternalSkillJob(jobId: string): Promise<InternalSkillJob> {
      if (typeof jobId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(jobId)) {
        throw new Error("Device job id is invalid.");
      }
      const res = await request<{ job: InternalSkillJob }>(
        `/internal-skills/jobs/${encodeURIComponent(jobId)}`,
        "GET",
      );
      if (!res || typeof res !== "object" || !res.job || typeof res.job !== "object") {
        throw new Error("Device job status response is invalid.");
      }
      return res.job;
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
  if (capability.sourceType === "internal") {
    const operations = capability.spec?.operations ?? [];
    const operationNeedsApproval = (operation: CapabilityOperationSpec): boolean => {
      if (typeof operation.requiresApproval === "boolean") return operation.requiresApproval;
      return capability.spec?.requiresApproval === true || operation.sideEffecting === true;
    };
    if (operationId) {
      const operation = operations.find((op) => op.id === operationId);
      // Unknown selections and missing metadata are never treated as safely read-only.
      return operation ? operationNeedsApproval(operation) : true;
    }
    if (operations.length > 0) return operations.some(operationNeedsApproval);
    return capability.spec?.requiresApproval !== false;
  }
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
      // Never round an integer (e.g. int64) before sending: reject values that
      // JavaScript cannot represent exactly instead of silently changing them.
      if (isIntegerInputFormat(input.format) && (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(parsed))) {
        throw new Error(`${input.name} নিরাপদ পূর্ণসংখ্যা হতে হবে।`);
      }
      out[input.name] = parsed;
    } else if (input.type === "boolean") {
      const lowered = raw.toLowerCase();
      if (!["true", "false", "1", "0", "yes", "no"].includes(lowered)) {
        throw new Error(`${input.name} true অথবা false হতে হবে।`);
      }
      out[input.name] = lowered === "true" || lowered === "1" || lowered === "yes";
    } else {
      if (typeof input.maxLength === "number" && Number.isFinite(input.maxLength)
        && input.maxLength > 0 && raw.length > input.maxLength) {
        throw new Error(`${input.name} সর্বোচ্চ ${input.maxLength} অক্ষরের হতে পারবে।`);
      }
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
