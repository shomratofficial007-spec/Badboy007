/**
 * Built-in Capability Category Catalog (Badboy007).
 *
 * Metadata-only registry of the 12 skill/MCP categories. Nothing here is
 * auto-connected, auto-run, or credential-bearing. Owners still configure
 * each capability through the existing Universal Capability Layer:
 *   Connected MCP → Adapter → Synthesized
 *
 * Security:
 * - No endpoints, API keys, tokens, or secrets.
 * - High-privilege categories are marked connected-only + approval-required.
 * - Synthesized example specs (when present) use only PRIMITIVE_TOOLS.
 */

export type CapabilityRisk = "read_only" | "side_effect" | "high_privilege";
export type CapabilitySourceType = "connected" | "adapter" | "synthesized";

export interface CapabilityCategoryTool {
  name: string;
  /** true when the tool may mutate state or spend money */
  sideEffecting: boolean;
  description?: string;
}

export interface CapabilityCategory {
  id: string;
  name: string;
  nameBn: string;
  description: string;
  descriptionBn: string;
  /** Preferred cascade source; Owner may still choose any allowed source. */
  preferredSource: CapabilitySourceType;
  /** Sources that are allowed for this category. */
  allowedSources: CapabilitySourceType[];
  risk: CapabilityRisk;
  /** Always true for side_effect / high_privilege. */
  requiresApproval: boolean;
  /** Suggested MCP / tool names for Connected registrations. */
  suggestedTools: CapabilityCategoryTool[];
  /** Optional owner-facing configuration hints (never secrets). */
  configHints: string[];
  /**
   * Optional example declarative spec for Synthesized / Adapter seeds.
   * Uses only whitelisted primitives. Never contains credentials or code.
   */
  exampleSynthesizedSpec?: {
    name: string;
    description: string;
    inputs: Array<{ name: string; type: "string" | "number" | "boolean"; required: boolean }>;
    steps: Array<{ tool: "guarded_http_fetch" | "read_public_docs" | "json_transform" | "calculator" | "current_datetime"; args?: Record<string, unknown> }>;
  };
  /** Notes for Owner / developers. */
  notes?: string;
}

/**
 * Canonical ordered catalog of the 12 categories.
 * Stable ids are intentional so UI and tests can key on them.
 */
export const CAPABILITY_CATEGORIES: readonly CapabilityCategory[] = [
  {
    id: "file_management",
    name: "File Management",
    nameBn: "\u09ab\u09be\u0987\u09b2 \u09aa\u09b0\u09bf\u099a\u09be\u09b2\u09a8\u09be",
    description: "Read, write, edit, search (grep), path match (glob), and shell-style operations via a connected MCP or tightly scoped adapters.",
    descriptionBn: "\u09aa\u09dc\u09be, \u09b2\u09c7\u0996\u09be, \u09b8\u09ae\u09cd\u09aa\u09be\u09a6\u09a8\u09be, \u099f\u09c7\u0995\u09cd\u09b8\u099f \u0996\u09cb\u0981\u099c\u09be (grep), \u09a8\u09be\u09ae \u0996\u09cb\u0981\u099c\u09be (glob) \u098f\u09ac\u0982 \u09b6\u09c7\u09b2 \u0985\u09aa\u09be\u09b0\u09c7\u09b6\u09a8 \u2014 Connected MCP \u09ac\u09be \u09b8\u09c0\u09ae\u09bf\u09a4 adapter \u09a6\u09bf\u09df\u09c7\u0964",
    preferredSource: "connected",
    allowedSources: ["connected", "adapter"],
    risk: "high_privilege",
    requiresApproval: true,
    suggestedTools: [
      { name: "read", sideEffecting: false, description: "Read file contents" },
      { name: "write", sideEffecting: true, description: "Create or overwrite a file" },
      { name: "edit", sideEffecting: true, description: "Patch an existing file" },
      { name: "grep", sideEffecting: false, description: "Search text in files" },
      { name: "glob", sideEffecting: false, description: "Match paths by pattern" },
      { name: "shell", sideEffecting: true, description: "Run a shell command" },
    ],
    configHints: [
      "Connect an MCP server that exposes safe file tools.",
      "Write/edit/shell always require Owner & user approval.",
      "Prefer workspace-scoped MCP endpoints; never embed credentials in the capability spec.",
    ],
    notes: "Shell and write tools must remain Connected MCP only. Do not synthesize shell from primitives.",
  },
  {
    id: "web_information",
    name: "Web & Information Gathering",
    nameBn: "\u0993\u09df\u09c7\u09ac \u0993 \u09a4\u09a5\u09cd\u09af \u09b8\u0982\u0997\u09cd\u09b0\u09b9",
    description: "Web search and page fetch/extract. All outbound URLs pass the SSRF guard; results are framed as untrusted data.",
    descriptionBn: "\u0993\u09df\u09c7\u09ac \u09b8\u09be\u09b0\u09cd\u099a \u0993 \u09aa\u09c7\u099c \u09ab\u09c7\u099a/\u098f\u0995\u09cd\u09b8\u099f\u09cd\u09b0\u09cd\u09af\u09be\u0995\u09cd\u099f\u0964 \u09b8\u09ac \u0986\u0989\u099f\u09ac\u09be\u0989\u09a8\u09cd\u09a1 URL SSRF \u0997\u09be\u09b0\u09cd\u09a1 \u09a6\u09bf\u09df\u09c7 \u09af\u09be\u09df; \u09ab\u09b2\u09be\u09ab\u09b2 untrusted \u09b9\u09bf\u09b8\u09c7\u09ac\u09c7 \u09ae\u09cb\u09a1\u09bc\u09be\u09a8\u09cb \u09b9\u09df\u0964",
    preferredSource: "adapter",
    allowedSources: ["connected", "adapter", "synthesized"],
    risk: "read_only",
    requiresApproval: false,
    suggestedTools: [
      { name: "websearch", sideEffecting: false, description: "Search the public web" },
      { name: "webfetch", sideEffecting: false, description: "Fetch and extract page text" },
      { name: "open_page", sideEffecting: false, description: "Open a public page and return text" },
    ],
    configHints: [
      "Adapter/OpenAPI over a public search or docs API, or Connected MCP.",
      "Synthesized form may use guarded_http_fetch only.",
    ],
    exampleSynthesizedSpec: {
      name: "Public page fetch (synthesized)",
      description: "Fetch a single public https URL through the SSRF guard and return text as untrusted data.",
      inputs: [{ name: "url", type: "string", required: true }],
      steps: [{ tool: "guarded_http_fetch", args: { url: "{{url}}", method: "GET" } }],
    },
    notes: "Output must always be wrapped with wrapUntrusted on the server path.",
  },
  {
    id: "image_video_generation",
    name: "Image & Video Generation",
    nameBn: "\u099b\u09ac\u09bf \u0993 \u09ad\u09bf\u09a1\u09bf\u0993 \u09a4\u09c8\u09b0\u09bf",
    description: "Generate images or short videos through an external provider MCP/adapter. Credentials stay in server-side Worker bindings only.",
    descriptionBn: "\u09ac\u09be\u09b9\u09cd\u09af\u09bf\u0995 \u09aa\u09cd\u09b0\u09cb\u09ad\u09be\u0987\u09a1\u09be\u09b0 MCP/adapter \u09a6\u09bf\u09df\u09c7 \u099b\u09ac\u09bf \u09ac\u09be \u09ad\u09bf\u09a1\u09bf\u0993 \u09a4\u09c8\u09b0\u09bf\u0964 \u0995\u09cd\u09b0\u09c7\u09a1\u09c7\u09a8\u09b6\u09bf\u09df\u09be\u09b2 \u09b6\u09c1\u09a7\u09c1 server-side Worker bindings-\u098f\u0964",
    preferredSource: "connected",
    allowedSources: ["connected", "adapter"],
    risk: "side_effect",
    requiresApproval: true,
    suggestedTools: [
      { name: "generate_image", sideEffecting: true, description: "Create an image from a prompt" },
      { name: "generate_video", sideEffecting: true, description: "Create a short video from a prompt" },
    ],
    configHints: [
      "Cost-bearing calls require Owner & user approval and outbound rate limits.",
      "Provider API keys belong in server-side Worker bindings, never in D1 or specs.",
    ],
  },
  {
    id: "browser_control",
    name: "Browser Control",
    nameBn: "\u09ac\u09cd\u09b0\u09be\u0989\u099c\u09be\u09b0 \u09a8\u09bf\u09df\u09a8\u09cd\u09a4\u09cd\u09b0\u09a3",
    description: "Antigravity-style Android browser automation: open page, fill fields, click, screenshot.",
    descriptionBn: "\u0985\u09cd\u09af\u09be\u09a8\u09cd\u099f\u09bf\u0997\u09cd\u09b0\u09cd\u09af\u09be\u09ad\u09bf\u099f\u09bf-\u09b8\u09cd\u099f\u09be\u0987\u09b2 \u0985\u09cd\u09af\u09be\u09a8\u09cd\u09a1\u09cd\u09b0\u09df\u09c7\u09a1 \u09ac\u09cd\u09b0\u09be\u0989\u099c\u09be\u09b0 \u0985\u099f\u09cb\u09ae\u09c7\u09b6\u09a8: \u09aa\u09c7\u099c \u0996\u09cb\u09b2\u09be, \u09ab\u09bf\u09b2\u09cd\u09a1 \u09aa\u09c2\u09b0\u09a3, \u0995\u09cd\u09b2\u09bf\u0995, \u09b8\u09cd\u0995\u09cd\u09b0\u09bf\u09a8\u09b6\u099f\u0964",
    preferredSource: "connected",
    allowedSources: ["connected"],
    risk: "high_privilege",
    requiresApproval: true,
    suggestedTools: [
      { name: "browser_open", sideEffecting: true },
      { name: "browser_click", sideEffecting: true },
      { name: "browser_fill", sideEffecting: true },
      { name: "browser_screenshot", sideEffecting: false },
    ],
    configHints: [
      "Connected MCP only (e.g. browser_mcp). Never synthesize browser automation.",
      "Every side-effecting action needs explicit Owner & user approval.",
    ],
    notes: "Never synthesize from PRIMITIVE_TOOLS.",
  },
  {
    id: "mini_app_development",
    name: "Mini-App Development",
    nameBn: "\u09ae\u09bf\u09a8\u09bf \u0985\u09cd\u09af\u09be\u09aa \u09a4\u09c8\u09b0\u09bf",
    description: "Create, run, validate, sign, and install mini-apps through a dedicated MCP.",
    descriptionBn: "\u09a1\u09c7\u09a1\u09bf\u0995\u09c7\u099f\u09c7\u09a1 MCP \u09a6\u09bf\u09df\u09c7 \u09ae\u09bf\u09a8\u09bf-\u0985\u09cd\u09af\u09be\u09aa \u09a4\u09c8\u09b0\u09bf, \u09b0\u09be\u09a8, \u09ad\u09cd\u09af\u09be\u09b2\u09bf\u09a1\u09c7\u099f, \u09b8\u09be\u0987\u09a8 \u0993 \u0987\u09a8\u09b8\u09cd\u099f\u09b2\u0964",
    preferredSource: "connected",
    allowedSources: ["connected"],
    risk: "high_privilege",
    requiresApproval: true,
    suggestedTools: [
      { name: "mini_app_create", sideEffecting: true },
      { name: "mini_app_run", sideEffecting: true },
      { name: "mini_app_validate", sideEffecting: false },
      { name: "mini_app_sign", sideEffecting: true },
      { name: "mini_app_install", sideEffecting: true },
    ],
    configHints: ["Connected MCP only (mini_app_developer_mcp). Badboy does not embed a mini-app runtime."],
  },
  {
    id: "reverse_engineering",
    name: "Reverse Engineering",
    nameBn: "\u09b0\u09bf\u09ad\u09be\u09b0\u09cd\u09b8 \u0987\u099e\u09cd\u099c\u09bf\u09a8\u09bf\u09df\u09be\u09b0\u09bf\u0982",
    description: "Analyze APK, Flutter, React Native, or Unity packages through a specialized MCP.",
    descriptionBn: "\u09ac\u09bf\u09b6\u09c7\u09b7 MCP \u09a6\u09bf\u09df\u09c7 APK / Flutter / React Native / Unity \u09aa\u09cd\u09af\u09be\u0995\u09c7\u099c \u09ac\u09bf\u09b6\u09cd\u09b2\u09c7\u09b7\u09a3\u0964",
    preferredSource: "connected",
    allowedSources: ["connected"],
    risk: "high_privilege",
    requiresApproval: true,
    suggestedTools: [
      { name: "rea_analyze_apk", sideEffecting: false },
      { name: "rea_list_components", sideEffecting: false },
    ],
    configHints: [
      "Connected MCP only (extension_rea / mcp-server-rea).",
      "All analysis output is untrusted data.",
    ],
    notes: "Extremely sensitive. No synthesized equivalent.",
  },
  {
    id: "pet_pack",
    name: "Pet Pack",
    nameBn: "\u09aa\u09c7\u099f \u09aa\u09cd\u09af\u09be\u0995",
    description: "Floating pet control and pet-pack assets (pixel-art / SVG / PNG / GIF).",
    descriptionBn: "\u09ab\u09cd\u09b2\u09cb\u099f\u09bf\u0982 \u09aa\u09c7\u099f \u09a8\u09bf\u09df\u09a8\u09cd\u09a4\u09cd\u09b0\u09a3 \u0993 \u09aa\u09c7\u099f-\u09aa\u09cd\u09af\u09be\u0995 \u0985\u09cd\u09af\u09be\u09b8\u09c7\u099f (\u09aa\u09bf\u0995\u09cd\u09b8\u09c7\u09b2-\u0986\u09b0\u09cd\u099f / SVG / PNG / GIF)\u0964",
    preferredSource: "connected",
    allowedSources: ["connected"],
    risk: "side_effect",
    requiresApproval: true,
    suggestedTools: [
      { name: "pet_show", sideEffecting: true },
      { name: "pet_hide", sideEffecting: true },
      { name: "pet_set_pack", sideEffecting: true },
    ],
    configHints: [
      "Connected MCP (pet_mcp). Complements the built-in Floating Assistant; does not replace it.",
    ],
  },
  {
    id: "language_translation",
    name: "Language / Interface Translation",
    nameBn: "\u09ad\u09be\u09b7\u09be \u0985\u09a8\u09c1\u09ac\u09be\u09a6",
    description: "Translate UI or interface text via MCP or a translation adapter.",
    descriptionBn: "MCP \u09ac\u09be translation adapter \u09a6\u09bf\u09df\u09c7 UI/\u0987\u09a8\u09cd\u099f\u09be\u09b0\u09ab\u09c7\u09b8 \u09aa\u09be\u09a0\u09cd\u09af \u0985\u09a8\u09c1\u09ac\u09be\u09a6\u0964",
    preferredSource: "adapter",
    allowedSources: ["connected", "adapter", "synthesized"],
    risk: "read_only",
    requiresApproval: false,
    suggestedTools: [
      { name: "translate_text", sideEffecting: false },
      { name: "language_detect", sideEffecting: false },
    ],
    configHints: ["Output remains untrusted-framed. Complements Badboy multi-language chat/voice."],
  },
  {
    id: "ui_design",
    name: "UI Design",
    nameBn: "\u0987\u0989\u0986\u0987 \u09a1\u09bf\u099c\u09be\u0987\u09a8",
    description: "Text/image \u2192 UI design and frontend code (design-time only).",
    descriptionBn: "\u099f\u09c7\u0995\u09cd\u09b8\u099f/\u099b\u09ac\u09bf \u09a5\u09c7\u0995\u09c7 \u0987\u0989\u0986\u0987 \u09a1\u09bf\u099c\u09be\u0987\u09a8 \u0993 \u09ab\u09cd\u09b0\u09a8\u09cd\u099f\u098f\u09a8\u09cd\u09a1 \u0995\u09cb\u09a1 (\u09b6\u09c1\u09a7\u09c1 \u09a1\u09bf\u099c\u09be\u0987\u09a8-\u099f\u09be\u0987\u09ae)\u0964",
    preferredSource: "connected",
    allowedSources: ["connected", "adapter"],
    risk: "side_effect",
    requiresApproval: true,
    suggestedTools: [
      { name: "stitch_design", sideEffecting: true },
      { name: "stitch_export_code", sideEffecting: false },
    ],
    configHints: [
      "Generated code is never auto-executed in the Worker.",
      "Promotion to production requires normal Owner PR process.",
    ],
  },
  {
    id: "content_classification",
    name: "Content Classification",
    nameBn: "\u0995\u09a8\u09cd\u099f\u09c7\u09a8\u09cd\u099f \u09b6\u09cd\u09b0\u09c7\u09a3\u09c0\u09ac\u09bf\u09ad\u09be\u0997",
    description: "Label/tag text, yes/no decisions, and simple ratings.",
    descriptionBn: "\u09aa\u09be\u09a0\u09cd\u09af \u09b2\u09c7\u09ac\u09c7\u09b2/\u099f\u09cd\u09af\u09be\u0997, \u09b9\u09cd\u09af\u09be\u0981/\u09a8\u09be \u09b8\u09bf\u09a6\u09cd\u09a7\u09be\u09a8\u09cd\u09a4 \u098f\u09ac\u0982 \u09b8\u09be\u09a7\u09be\u09b0\u09a3 \u09b0\u09c7\u099f\u09bf\u0982\u0964",
    preferredSource: "synthesized",
    allowedSources: ["connected", "adapter", "synthesized"],
    risk: "read_only",
    requiresApproval: false,
    suggestedTools: [
      { name: "classify", sideEffecting: false },
      { name: "label_text", sideEffecting: false },
      { name: "rate_content", sideEffecting: false },
    ],
    configHints: ["May be a small synthesized skill using json_transform / calculator primitives, or a Connected MCP."],
    exampleSynthesizedSpec: {
      name: "Simple label transform (synthesized)",
      description: "Transform structured classification input with the json_transform primitive.",
      inputs: [
        { name: "payload", type: "string", required: true },
        { name: "label", type: "string", required: true },
      ],
      steps: [{ tool: "json_transform", args: { expression: "label" } }],
    },
  },
  {
    id: "subagent",
    name: "Sub-agent",
    nameBn: "\u09b8\u09be\u09ac\u098f\u099c\u09c7\u09a8\u09cd\u099f",
    description: "Multi-step research helper agent with a clear boundary from normal Chat/Voice routing.",
    descriptionBn: "\u09ae\u09be\u09b2\u09cd\u099f\u09bf-\u09b8\u09cd\u099f\u09c7\u09aa \u09b0\u09bf\u09b8\u09be\u09b0\u09cd\u099a \u09b9\u09c7\u09b2\u09cd\u09aa\u09be\u09b0 \u098f\u099c\u09c7\u09a8\u09cd\u099f \u2014 \u09b8\u09be\u09a7\u09be\u09b0\u09a3 Chat/Voice \u09b0\u09be\u0989\u099f\u09bf\u09a2 \u09a5\u09c7\u0995\u09c7 \u0986\u09b2\u09be\u09a6\u09be \u09b8\u09c0\u09ae\u09be\u09a8\u09be\u0964",
    preferredSource: "connected",
    allowedSources: ["connected"],
    risk: "side_effect",
    requiresApproval: true,
    suggestedTools: [
      { name: "subagent_run", sideEffecting: true },
      { name: "subagent_status", sideEffecting: false },
    ],
    configHints: [
      "Prefer the existing Developer Agent engine isolation.",
      "External sub-agent only as Connected MCP with explicit Owner config.",
    ],
  },
  {
    id: "session_worktree",
    name: "Session & Worktree Management",
    nameBn: "\u09b8\u09c7\u09b6\u09a8 \u0993 \u0993\u09af\u09bc\u09be\u09b0\u09cd\u0995\u099f\u09cd\u09b0\u09bf \u09aa\u09b0\u09bf\u099a\u09be\u09b2\u09a8\u09be",
    description: "Create sessions, list worktrees, and related developer operations.",
    descriptionBn: "\u09b8\u09c7\u09b6\u09a8 \u09a4\u09c8\u09b0\u09bf, \u0993\u09af\u09bc\u09be\u09b0\u09cd\u0995\u099f\u09cd\u09b0\u09bf \u09a4\u09be\u09b2\u09bf\u0995\u09be \u098f\u09ac\u0982 \u09b8\u0982\u09b6\u09cd\u09b2\u09bf\u09b7\u09cd\u099f \u09a1\u09c7\u09ad\u09c7\u09b2\u09aa\u09be\u09b0 \u0985\u09aa\u09be\u09b0\u09c7\u09b6\u09a8\u0964",
    preferredSource: "connected",
    allowedSources: ["connected"],
    risk: "high_privilege",
    requiresApproval: true,
    suggestedTools: [
      { name: "session_create", sideEffecting: true },
      { name: "worktree_list", sideEffecting: false },
      { name: "worktree_ops", sideEffecting: true },
    ],
    configHints: [
      "Dev-time tooling only (tools.opencode style).",
      "Never expose to ordinary chat without explicit Owner configuration.",
    ],
  },
] as const;

export function listCapabilityCategories(): CapabilityCategory[] {
  return CAPABILITY_CATEGORIES.map((category) => ({ ...category }));
}

export function getCapabilityCategory(id: string): CapabilityCategory | undefined {
  const normalized = id.trim().toLowerCase();
  return CAPABILITY_CATEGORIES.find((category) => category.id === normalized);
}

/** Stable count for tests and UI badges. */
export const CAPABILITY_CATEGORY_COUNT = CAPABILITY_CATEGORIES.length;
