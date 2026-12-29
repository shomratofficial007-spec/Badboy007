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

/** Built-in category catalog entry (server metadata; no secrets). */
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
  authToken?: string;
}

export interface RunCapabilityOptions {
  mcpTool?: string;
  mcpArguments?: Record<string, unknown>;
  authToken?: string;
  operation?: string;
}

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

export function supportsCapabilitiesScreen(os: string, version: string | number): boolean {
  if (os !== "android") return true;
  const major = typeof version === "number" ? version : Number.parseInt(String(version).split(".")[0] ?? "0", 10);
  return Number.isFinite(major) ? major >= 24 : true;
}

function stepsRequireApproval(steps: CapabilitySpecStep[]): boolean {
  return steps.some((step) => {
    const tool = String(step.tool || "").toLowerCase();
    return !/^(get|list|read|search|find|fetch|query|describe|show|view|count|check|inspect|lookup|resolve|browse|retrieve|stat|status|info|explain|preview|validate|calculate|compute|convert|format|summarize|translate)/.test(tool);
  });
}

export function capabilityOperation(
  capability: CapabilityRecord,
  operationId: string,
): CapabilityOperationSpec | undefined {
  return (capability.spec?.operations ?? []).find((operation) => operation.id === operationId);
}

export function capabilityRequiresApproval(capability: CapabilityRecord, operationId?: string): boolean {
  if (capability.sourceType === "connected") return true;
  const operations = capability.spec?.operations ?? [];
  if (operationId) {
    const operation = operations.find((op) => op.id === operationId);
    return operation ? stepsRequireApproval(operation.steps ?? []) : true;
  }
  if (operations.length > 0) return operations.some((operation) => stepsRequireApproval(operation.steps ?? []));
  return stepsRequireApproval(capability.spec?.steps ?? []);
}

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
      const num = Number(raw);
      if (!Number.isFinite(num)) throw new Error(`${input.name} সংখ্যা হতে হবে।`);
      if (isIntegerInputFormat(input.format) && !Number.isInteger(num)) {
        throw new Error(`${input.name} পূর্ণসংখ্যা হতে হবে।`);
      }
      out[input.name] = num;
    } else if (input.type === "boolean") {
      out[input.name] = raw === "true" || raw === "1" || raw === "yes";
    } else {
      out[input.name] = raw;
    }
  }
  return out;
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
      const body: Record<string, unknown> = { text };
      if (opts.mcpEndpoint) body.mcpEndpoint = opts.mcpEndpoint;
      if (opts.openApiUrl) body.openApiUrl = opts.openApiUrl;
      if (opts.authToken) body.authToken = opts.authToken;
      const res = await request<{ sourceType: CapabilitySourceType; label: string; capability: CapabilityRecord }>("/capabilities/intent", "POST", body);
      return res;
    },
    async run(
      id: string,
      inputs: Record<string, unknown>,
      approved: boolean,
      opts: RunCapabilityOptions = {},
    ): Promise<{ label: string; sourceType: CapabilitySourceType; outputs: unknown }> {
      const body: Record<string, unknown> = { inputs, approved };
      if (opts.mcpTool) body.mcpTool = opts.mcpTool;
      if (opts.mcpArguments) body.mcpArguments = opts.mcpArguments;
      if (opts.authToken) body.authToken = opts.authToken;
      if (opts.operation) body.operation = opts.operation;
      return request(`/capabilities/${encodeURIComponent(id)}/run`, "POST", body);
    },
    async remove(id: string): Promise<void> {
      await request(`/capabilities/${encodeURIComponent(id)}`, "DELETE");
    },
  };
}

export const capabilityClient = createCapabilityClient();
