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

export interface CapabilityRecord {
  id: string;
  name: string;
  sourceType: CapabilitySourceType;
  label: string;
  status: string;
  createdAt: string;
  lastUsedAt: string | null;
  spec: { steps?: CapabilitySpecStep[] } | null;
}

type Requester = <T>(path: string, method: "GET" | "POST" | "DELETE", body?: Record<string, unknown>) => Promise<T>;

export function createCapabilityClient(request: Requester = requestOwnerJson as Requester) {
  return {
    async list(): Promise<CapabilityRecord[]> {
      const res = await request<{ capabilities: CapabilityRecord[] }>("/capabilities", "GET");
      return Array.isArray(res.capabilities) ? res.capabilities : [];
    },
    async resolveIntent(text: string, opts: { mcpEndpoint?: string } = {}): Promise<{ sourceType: CapabilitySourceType; label: string; capability: CapabilityRecord }> {
      return request("/capabilities/intent", "POST", {
        text,
        ...(opts.mcpEndpoint ? { mcpEndpoint: opts.mcpEndpoint } : {}),
      });
    },
    async run(id: string, inputs: Record<string, unknown>, approved = false): Promise<unknown> {
      return request(`/capabilities/${id}/run`, "POST", { inputs, approved });
    },
    async remove(id: string): Promise<void> {
      await request(`/capabilities/${id}`, "DELETE");
    },
  };
}

export const capabilityClient = createCapabilityClient();

/** Mirrors the server approval rule: any non-GET/HEAD fetch step needs Owner confirmation. */
export function capabilityRequiresApproval(capability: CapabilityRecord): boolean {
  const steps = capability.spec?.steps ?? [];
  return steps.some((step) => {
    const method = typeof step.args?.method === "string" ? step.args.method.toUpperCase() : "GET";
    return (step.tool === "guarded_http_fetch" || step.tool === "read_public_docs") && method !== "GET" && method !== "HEAD";
  });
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
