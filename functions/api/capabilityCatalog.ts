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

type ToolSeed = readonly [name: string, sideEffecting: boolean, description?: string];

/**
 * Builds one catalog entry from compact positional metadata so the shared
 * category schema is defined once instead of repeated for every category.
 */
function category(
  id: string,
  namePair: readonly [string, string],
  descriptionPair: readonly [string, string],
  preferredSource: CapabilitySourceType,
  allowedSources: CapabilitySourceType[],
  risk: CapabilityRisk,
  requiresApproval: boolean,
  toolSeeds: readonly ToolSeed[],
  configHints: string[],
  extras: {
    exampleSynthesizedSpec?: CapabilityCategory["exampleSynthesizedSpec"];
    notes?: string;
  } = {},
): CapabilityCategory {
  return {
    id,
    name: namePair[0],
    nameBn: namePair[1],
    description: descriptionPair[0],
    descriptionBn: descriptionPair[1],
    preferredSource,
    allowedSources,
    risk,
    requiresApproval,
    suggestedTools: toolSeeds.map(([name, sideEffecting, description]) => ({
      name,
      sideEffecting,
      ...(description === undefined ? {} : { description }),
    })),
    configHints,
    ...extras,
  };
}

/**
 * Canonical ordered catalog of the 12 categories.
 * Stable ids are intentional so UI and tests can key on them.
 */
export const CAPABILITY_CATEGORIES: readonly CapabilityCategory[] = [
  category(
    "file_management",
    ["File Management", "\u09ab\u09be\u0987\u09b2 \u09aa\u09b0\u09bf\u099a\u09be\u09b2\u09a8\u09be"],
    ["Read, write, edit, search (grep), path match (glob), and shell-style operations via a connected MCP or tightly scoped adapters.", "\u09aa\u09dc\u09be, \u09b2\u09c7\u0996\u09be, \u09b8\u09ae\u09cd\u09aa\u09be\u09a6\u09a8\u09be, \u099f\u09c7\u0995\u09cd\u09b8\u099f \u0996\u09cb\u0981\u099c\u09be (grep), \u09a8\u09be\u09ae \u0996\u09cb\u0981\u099c\u09be (glob) \u098f\u09ac\u0982 \u09b6\u09c7\u09b2 \u0985\u09aa\u09be\u09b0\u09c7\u09b6\u09a8 \u2014 Connected MCP \u09ac\u09be \u09b8\u09c0\u09ae\u09bf\u09a4 adapter \u09a6\u09bf\u09df\u09c7\u0964"],
    "connected",
    ["connected", "adapter"],
    "high_privilege",
    true,
    [
      ["read", false, "Read file contents"],
      ["write", true, "Create or overwrite a file"],
      ["edit", true, "Patch an existing file"],
      ["grep", false, "Search text in files"],
      ["glob", false, "Match paths by pattern"],
      ["shell", true, "Run a shell command"],
    ],
    ["Connect an MCP server that exposes safe file tools.", "Write/edit/shell always require Owner & user approval.", "Prefer workspace-scoped MCP endpoints; never embed credentials in the capability spec."],
    {
      notes: "Shell and write tools must remain Connected MCP only. Do not synthesize shell from primitives.",
    },
  ),
  category(
    "web_information",
    ["Web & Information Gathering", "\u0993\u09df\u09c7\u09ac \u0993 \u09a4\u09a5\u09cd\u09af \u09b8\u0982\u0997\u09cd\u09b0\u09b9"],
    ["Web search and page fetch/extract. All outbound URLs pass the SSRF guard; results are framed as untrusted data.", "\u0993\u09df\u09c7\u09ac \u09b8\u09be\u09b0\u09cd\u099a \u0993 \u09aa\u09c7\u099c \u09ab\u09c7\u099a/\u098f\u0995\u09cd\u09b8\u099f\u09cd\u09b0\u09cd\u09af\u09be\u0995\u09cd\u099f\u0964 \u09b8\u09ac \u0986\u0989\u099f\u09ac\u09be\u0989\u09a8\u09cd\u09a1 URL SSRF \u0997\u09be\u09b0\u09cd\u09a1 \u09a6\u09bf\u09df\u09c7 \u09af\u09be\u09df; \u09ab\u09b2\u09be\u09ab\u09b2 untrusted \u09b9\u09bf\u09b8\u09c7\u09ac\u09c7 \u09ae\u09cb\u09a1\u09bc\u09be\u09a8\u09cb \u09b9\u09df\u0964"],
    "adapter",
    ["connected", "adapter", "synthesized"],
    "read_only",
    false,
    [
      ["websearch", false, "Search the public web"],
      ["webfetch", false, "Fetch and extract page text"],
      ["open_page", false, "Open a public page and return text"],
    ],
    ["Adapter/OpenAPI over a public search or docs API, or Connected MCP.", "Synthesized form may use guarded_http_fetch only."],
    {
      exampleSynthesizedSpec: {"name": "Public page fetch (synthesized)", "description": "Fetch a single public https URL through the SSRF guard and return text as untrusted data.", "inputs": [{"name": "url", "type": "string", "required": true}], "steps": [{"tool": "guarded_http_fetch", "args": {"url": "{{url}}", "method": "GET"}}]},
      notes: "Output must always be wrapped with wrapUntrusted on the server path.",
    },
  ),
  category(
    "image_video_generation",
    ["Image & Video Generation", "\u099b\u09ac\u09bf \u0993 \u09ad\u09bf\u09a1\u09bf\u0993 \u09a4\u09c8\u09b0\u09bf"],
    ["Generate images or short videos through an external provider MCP/adapter. Credentials stay in server-side Worker bindings only.", "\u09ac\u09be\u09b9\u09cd\u09af\u09bf\u0995 \u09aa\u09cd\u09b0\u09cb\u09ad\u09be\u0987\u09a1\u09be\u09b0 MCP/adapter \u09a6\u09bf\u09df\u09c7 \u099b\u09ac\u09bf \u09ac\u09be \u09ad\u09bf\u09a1\u09bf\u0993 \u09a4\u09c8\u09b0\u09bf\u0964 \u0995\u09cd\u09b0\u09c7\u09a1\u09c7\u09a8\u09b6\u09bf\u09df\u09be\u09b2 \u09b6\u09c1\u09a7\u09c1 server-side Worker bindings-\u098f\u0964"],
    "connected",
    ["connected", "adapter"],
    "side_effect",
    true,
    [
      ["generate_image", true, "Create an image from a prompt"],
      ["generate_video", true, "Create a short video from a prompt"],
    ],
    ["Cost-bearing calls require Owner & user approval and outbound rate limits.", "Provider API keys belong in server-side Worker bindings, never in D1 or specs."],
  ),
  category(
    "browser_control",
    ["Browser Control", "\u09ac\u09cd\u09b0\u09be\u0989\u099c\u09be\u09b0 \u09a8\u09bf\u09df\u09a8\u09cd\u09a4\u09cd\u09b0\u09a3"],
    ["Antigravity-style Android browser automation: open page, fill fields, click, screenshot.", "\u0985\u09cd\u09af\u09be\u09a8\u09cd\u099f\u09bf\u0997\u09cd\u09b0\u09cd\u09af\u09be\u09ad\u09bf\u099f\u09bf-\u09b8\u09cd\u099f\u09be\u0987\u09b2 \u0985\u09cd\u09af\u09be\u09a8\u09cd\u09a1\u09cd\u09b0\u09df\u09c7\u09a1 \u09ac\u09cd\u09b0\u09be\u0989\u099c\u09be\u09b0 \u0985\u099f\u09cb\u09ae\u09c7\u09b6\u09a8: \u09aa\u09c7\u099c \u0996\u09cb\u09b2\u09be, \u09ab\u09bf\u09b2\u09cd\u09a1 \u09aa\u09c2\u09b0\u09a3, \u0995\u09cd\u09b2\u09bf\u0995, \u09b8\u09cd\u0995\u09cd\u09b0\u09bf\u09a8\u09b6\u099f\u0964"],
    "connected",
    ["connected"],
    "high_privilege",
    true,
    [
      ["browser_open", true],
      ["browser_click", true],
      ["browser_fill", true],
      ["browser_screenshot", false],
    ],
    ["Connected MCP only (e.g. browser_mcp). Never synthesize browser automation.", "Every side-effecting action needs explicit Owner & user approval."],
    {
      notes: "Never synthesize from PRIMITIVE_TOOLS.",
    },
  ),
  category(
    "mini_app_development",
    ["Mini-App Development", "\u09ae\u09bf\u09a8\u09bf \u0985\u09cd\u09af\u09be\u09aa \u09a4\u09c8\u09b0\u09bf"],
    ["Create, run, validate, sign, and install mini-apps through a dedicated MCP.", "\u09a1\u09c7\u09a1\u09bf\u0995\u09c7\u099f\u09c7\u09a1 MCP \u09a6\u09bf\u09df\u09c7 \u09ae\u09bf\u09a8\u09bf-\u0985\u09cd\u09af\u09be\u09aa \u09a4\u09c8\u09b0\u09bf, \u09b0\u09be\u09a8, \u09ad\u09cd\u09af\u09be\u09b2\u09bf\u09a1\u09c7\u099f, \u09b8\u09be\u0987\u09a8 \u0993 \u0987\u09a8\u09b8\u09cd\u099f\u09b2\u0964"],
    "connected",
    ["connected"],
    "high_privilege",
    true,
    [
      ["mini_app_create", true],
      ["mini_app_run", true],
      ["mini_app_validate", false],
      ["mini_app_sign", true],
      ["mini_app_install", true],
    ],
    ["Connected MCP only (mini_app_developer_mcp). Badboy does not embed a mini-app runtime."],
  ),
  category(
    "reverse_engineering",
    ["Reverse Engineering", "\u09b0\u09bf\u09ad\u09be\u09b0\u09cd\u09b8 \u0987\u099e\u09cd\u099c\u09bf\u09a8\u09bf\u09df\u09be\u09b0\u09bf\u0982"],
    ["Analyze APK, Flutter, React Native, or Unity packages through a specialized MCP.", "\u09ac\u09bf\u09b6\u09c7\u09b7 MCP \u09a6\u09bf\u09df\u09c7 APK / Flutter / React Native / Unity \u09aa\u09cd\u09af\u09be\u0995\u09c7\u099c \u09ac\u09bf\u09b6\u09cd\u09b2\u09c7\u09b7\u09a3\u0964"],
    "connected",
    ["connected"],
    "high_privilege",
    true,
    [
      ["rea_analyze_apk", false],
      ["rea_list_components", false],
    ],
    ["Connected MCP only (extension_rea / mcp-server-rea).", "All analysis output is untrusted data."],
    {
      notes: "Extremely sensitive. No synthesized equivalent.",
    },
  ),
  category(
    "pet_pack",
    ["Pet Pack", "\u09aa\u09c7\u099f \u09aa\u09cd\u09af\u09be\u0995"],
    ["Floating pet control and pet-pack assets (pixel-art / SVG / PNG / GIF).", "\u09ab\u09cd\u09b2\u09cb\u099f\u09bf\u0982 \u09aa\u09c7\u099f \u09a8\u09bf\u09df\u09a8\u09cd\u09a4\u09cd\u09b0\u09a3 \u0993 \u09aa\u09c7\u099f-\u09aa\u09cd\u09af\u09be\u0995 \u0985\u09cd\u09af\u09be\u09b8\u09c7\u099f (\u09aa\u09bf\u0995\u09cd\u09b8\u09c7\u09b2-\u0986\u09b0\u09cd\u099f / SVG / PNG / GIF)\u0964"],
    "connected",
    ["connected"],
    "side_effect",
    true,
    [
      ["pet_show", true],
      ["pet_hide", true],
      ["pet_set_pack", true],
    ],
    ["Connected MCP (pet_mcp). Complements the built-in Floating Assistant; does not replace it."],
  ),
  category(
    "language_translation",
    ["Language / Interface Translation", "\u09ad\u09be\u09b7\u09be \u0985\u09a8\u09c1\u09ac\u09be\u09a6"],
    ["Translate UI or interface text via MCP or a translation adapter.", "MCP \u09ac\u09be translation adapter \u09a6\u09bf\u09df\u09c7 UI/\u0987\u09a8\u09cd\u099f\u09be\u09b0\u09ab\u09c7\u09b8 \u09aa\u09be\u09a0\u09cd\u09af \u0985\u09a8\u09c1\u09ac\u09be\u09a6\u0964"],
    "adapter",
    ["connected", "adapter", "synthesized"],
    "read_only",
    false,
    [
      ["translate_text", false],
      ["language_detect", false],
    ],
    ["Output remains untrusted-framed. Complements Badboy multi-language chat/voice."],
  ),
  category(
    "ui_design",
    ["UI Design", "\u0987\u0989\u0986\u0987 \u09a1\u09bf\u099c\u09be\u0987\u09a8"],
    ["Text/image \u2192 UI design and frontend code (design-time only).", "\u099f\u09c7\u0995\u09cd\u09b8\u099f/\u099b\u09ac\u09bf \u09a5\u09c7\u0995\u09c7 \u0987\u0989\u0986\u0987 \u09a1\u09bf\u099c\u09be\u0987\u09a8 \u0993 \u09ab\u09cd\u09b0\u09a8\u09cd\u099f\u098f\u09a8\u09cd\u09a1 \u0995\u09cb\u09a1 (\u09b6\u09c1\u09a7\u09c1 \u09a1\u09bf\u099c\u09be\u0987\u09a8-\u099f\u09be\u0987\u09ae)\u0964"],
    "connected",
    ["connected", "adapter"],
    "side_effect",
    true,
    [
      ["stitch_design", true],
      ["stitch_export_code", false],
    ],
    ["Generated code is never auto-executed in the Worker.", "Promotion to production requires normal Owner PR process."],
  ),
  category(
    "content_classification",
    ["Content Classification", "\u0995\u09a8\u09cd\u099f\u09c7\u09a8\u09cd\u099f \u09b6\u09cd\u09b0\u09c7\u09a3\u09c0\u09ac\u09bf\u09ad\u09be\u0997"],
    ["Label/tag text, yes/no decisions, and simple ratings.", "\u09aa\u09be\u09a0\u09cd\u09af \u09b2\u09c7\u09ac\u09c7\u09b2/\u099f\u09cd\u09af\u09be\u0997, \u09b9\u09cd\u09af\u09be\u0981/\u09a8\u09be \u09b8\u09bf\u09a6\u09cd\u09a7\u09be\u09a8\u09cd\u09a4 \u098f\u09ac\u0982 \u09b8\u09be\u09a7\u09be\u09b0\u09a3 \u09b0\u09c7\u099f\u09bf\u0982\u0964"],
    "synthesized",
    ["connected", "adapter", "synthesized"],
    "read_only",
    false,
    [
      ["classify", false],
      ["label_text", false],
      ["rate_content", false],
    ],
    ["May be a small synthesized skill using json_transform / calculator primitives, or a Connected MCP."],
  ),
  category(
    "subagent",
    ["Sub-agent", "\u09b8\u09be\u09ac\u098f\u099c\u09c7\u09a8\u09cd\u099f"],
    ["Multi-step research helper agent with a clear boundary from normal Chat/Voice routing.", "\u09ae\u09be\u09b2\u09cd\u099f\u09bf-\u09b8\u09cd\u099f\u09c7\u09aa \u09b0\u09bf\u09b8\u09be\u09b0\u09cd\u099a \u09b9\u09c7\u09b2\u09cd\u09aa\u09be\u09b0 \u098f\u099c\u09c7\u09a8\u09cd\u099f \u2014 \u09b8\u09be\u09a7\u09be\u09b0\u09a3 Chat/Voice \u09b0\u09be\u0989\u099f\u09bf\u09a2 \u09a5\u09c7\u0995\u09c7 \u0986\u09b2\u09be\u09a6\u09be \u09b8\u09c0\u09ae\u09be\u09a8\u09be\u0964"],
    "connected",
    ["connected"],
    "side_effect",
    true,
    [
      ["subagent_run", true],
      ["subagent_status", false],
    ],
    ["Prefer the existing Developer Agent engine isolation.", "External sub-agent only as Connected MCP with explicit Owner config."],
  ),
  category(
    "session_worktree",
    ["Session & Worktree Management", "\u09b8\u09c7\u09b6\u09a8 \u0993 \u0993\u09af\u09bc\u09be\u09b0\u09cd\u0995\u099f\u09cd\u09b0\u09bf \u09aa\u09b0\u09bf\u099a\u09be\u09b2\u09a8\u09be"],
    ["Create sessions, list worktrees, and related developer operations.", "\u09b8\u09c7\u09b6\u09a8 \u09a4\u09c8\u09b0\u09bf, \u0993\u09af\u09bc\u09be\u09b0\u09cd\u0995\u099f\u09cd\u09b0\u09bf \u09a4\u09be\u09b2\u09bf\u0995\u09be \u098f\u09ac\u0982 \u09b8\u0982\u09b6\u09cd\u09b2\u09bf\u09b7\u09cd\u099f \u09a1\u09c7\u09ad\u09c7\u09b2\u09aa\u09be\u09b0 \u0985\u09aa\u09be\u09b0\u09c7\u09b6\u09a8\u0964"],
    "connected",
    ["connected"],
    "high_privilege",
    true,
    [
      ["session_create", true],
      ["worktree_list", false],
      ["worktree_ops", true],
    ],
    ["Dev-time tooling only (tools.opencode style).", "Never expose to ordinary chat without explicit Owner configuration."],
  ),
];

export function listCapabilityCategories(): CapabilityCategory[] {
  return CAPABILITY_CATEGORIES.map((category) => ({ ...category }));
}

export function getCapabilityCategory(id: string): CapabilityCategory | undefined {
  const normalized = id.trim().toLowerCase();
  return CAPABILITY_CATEGORIES.find((category) => category.id === normalized);
}

/** Stable count for tests and UI badges. */
export const CAPABILITY_CATEGORY_COUNT = CAPABILITY_CATEGORIES.length;
