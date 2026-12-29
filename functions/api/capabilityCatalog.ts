/**
 * Built-in Capability Category Catalog (Badboy007).
 * Metadata-only registry of 12 skill/MCP categories. No secrets, no auto-connect.
 */
export type CapabilityRisk = "read_only" | "side_effect" | "high_privilege";
export type CapabilitySourceType = "connected" | "adapter" | "synthesized";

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
  exampleSynthesizedSpec?: {
    name: string;
    description: string;
    inputs: Array<{ name: string; type: "string" | "number" | "boolean"; required: boolean }>;
    steps: Array<{ tool: "guarded_http_fetch" | "read_public_docs" | "json_transform" | "calculator" | "current_datetime"; args?: Record<string, unknown> }>;
  };
  notes?: string;
}

export const CAPABILITY_CATEGORIES: readonly CapabilityCategory[] = [
  {
    id: "file_management",
    name: "File Management",
    nameBn: "File Management",
    description: "Read, write, edit, grep, glob, shell via Connected MCP or scoped adapters.",
    descriptionBn: "Read/write/edit/grep/glob/shell — Connected MCP preferred.",
    preferredSource: "connected",
    allowedSources: ["connected", "adapter"],
    risk: "high_privilege",
    requiresApproval: true,
    suggestedTools: [
      { name: "read", sideEffecting: false },
      { name: "write", sideEffecting: true },
      { name: "edit", sideEffecting: true },
      { name: "grep", sideEffecting: false },
      { name: "glob", sideEffecting: false },
      { name: "shell", sideEffecting: true },
    ],
    configHints: ["Write/edit/shell require Owner & user approval.", "Never embed credentials in specs."],
    notes: "Do not synthesize shell from primitives.",
  },
  {
    id: "web_information",
    name: "Web & Information Gathering",
    nameBn: "Web & Information",
    description: "Web search and page fetch through SSRF guard; output untrusted-framed.",
    descriptionBn: "Web search and page fetch; SSRF guarded.",
    preferredSource: "adapter",
    allowedSources: ["connected", "adapter", "synthesized"],
    risk: "read_only",
    requiresApproval: false,
    suggestedTools: [
      { name: "websearch", sideEffecting: false },
      { name: "webfetch", sideEffecting: false },
      { name: "open_page", sideEffecting: false },
    ],
    configHints: ["Synthesized form may use guarded_http_fetch only."],
    exampleSynthesizedSpec: {
      name: "Public page fetch (synthesized)",
      description: "Fetch one public https URL via SSRF guard.",
      inputs: [{ name: "url", type: "string", required: true }],
      steps: [{ tool: "guarded_http_fetch", args: { url: "{{url}}", method: "GET" } }],
    },
  },
  {
    id: "image_video_generation",
    name: "Image & Video Generation",
    nameBn: "Image & Video",
    description: "External provider MCP/adapter for image and video generation.",
    descriptionBn: "External provider for image/video generation.",
    preferredSource: "connected",
    allowedSources: ["connected", "adapter"],
    risk: "side_effect",
    requiresApproval: true,
    suggestedTools: [
      { name: "generate_image", sideEffecting: true },
      { name: "generate_video", sideEffecting: true },
    ],
    configHints: ["Credentials only in server-side Worker bindings.", "Cost-bearing calls need approval."],
  },
  {
    id: "browser_control",
    name: "Browser Control",
    nameBn: "Browser Control",
    description: "Connected MCP only: open, fill, click, screenshot.",
    descriptionBn: "Connected MCP only for browser automation.",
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
    configHints: ["Never synthesize browser automation."],
  },
  {
    id: "mini_app_development",
    name: "Mini-App Development",
    nameBn: "Mini-App Development",
    description: "Connected MCP only for create/run/validate/sign/install.",
    descriptionBn: "Connected MCP only for mini-apps.",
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
    configHints: ["mini_app_developer_mcp style Connected MCP."],
  },
  {
    id: "reverse_engineering",
    name: "Reverse Engineering",
    nameBn: "Reverse Engineering",
    description: "Connected MCP only for APK/Flutter/RN/Unity analysis.",
    descriptionBn: "Connected MCP only; untrusted output.",
    preferredSource: "connected",
    allowedSources: ["connected"],
    risk: "high_privilege",
    requiresApproval: true,
    suggestedTools: [
      { name: "rea_analyze_apk", sideEffecting: false },
      { name: "rea_list_components", sideEffecting: false },
    ],
    configHints: ["extension_rea / mcp-server-rea style."],
  },
  {
    id: "pet_pack",
    name: "Pet Pack",
    nameBn: "Pet Pack",
    description: "Floating pet control via Connected MCP; complements built-in bubble.",
    descriptionBn: "pet_mcp Connected MCP; does not replace Jarvis bubble.",
    preferredSource: "connected",
    allowedSources: ["connected"],
    risk: "side_effect",
    requiresApproval: true,
    suggestedTools: [
      { name: "pet_show", sideEffecting: true },
      { name: "pet_hide", sideEffecting: true },
      { name: "pet_set_pack", sideEffecting: true },
    ],
    configHints: ["Complements Floating Assistant."],
  },
  {
    id: "language_translation",
    name: "Language / Interface Translation",
    nameBn: "Language Translation",
    description: "Translate UI text via MCP or adapter; untrusted-framed output.",
    descriptionBn: "UI text translation; untrusted-framed.",
    preferredSource: "adapter",
    allowedSources: ["connected", "adapter", "synthesized"],
    risk: "read_only",
    requiresApproval: false,
    suggestedTools: [
      { name: "translate_text", sideEffecting: false },
      { name: "language_detect", sideEffecting: false },
    ],
    configHints: ["Complements multi-language chat/voice."],
  },
  {
    id: "ui_design",
    name: "UI Design",
    nameBn: "UI Design",
    description: "Design-time UI/code generation; never auto-executed.",
    descriptionBn: "Design-time only; no auto-execute.",
    preferredSource: "connected",
    allowedSources: ["connected", "adapter"],
    risk: "side_effect",
    requiresApproval: true,
    suggestedTools: [
      { name: "stitch_design", sideEffecting: true },
      { name: "stitch_export_code", sideEffecting: false },
    ],
    configHints: ["Promotion requires normal PR process."],
  },
  {
    id: "content_classification",
    name: "Content Classification",
    nameBn: "Content Classification",
    description: "Labels, yes/no, ratings via MCP/adapter/synthesized primitives.",
    descriptionBn: "Labels/tags/ratings.",
    preferredSource: "synthesized",
    allowedSources: ["connected", "adapter", "synthesized"],
    risk: "read_only",
    requiresApproval: false,
    suggestedTools: [
      { name: "classify", sideEffecting: false },
      { name: "label_text", sideEffecting: false },
      { name: "rate_content", sideEffecting: false },
    ],
    configHints: ["May use json_transform primitive."],
    exampleSynthesizedSpec: {
      name: "Simple label transform (synthesized)",
      description: "json_transform based label step.",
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
    nameBn: "Sub-agent",
    description: "Multi-step helper; boundary from normal Chat/Voice routing.",
    descriptionBn: "Multi-step helper; isolated from Chat/Voice.",
    preferredSource: "connected",
    allowedSources: ["connected"],
    risk: "side_effect",
    requiresApproval: true,
    suggestedTools: [
      { name: "subagent_run", sideEffecting: true },
      { name: "subagent_status", sideEffecting: false },
    ],
    configHints: ["Prefer existing Developer Agent isolation."],
  },
  {
    id: "session_worktree",
    name: "Session & Worktree Management",
    nameBn: "Session & Worktree",
    description: "Dev-time session/worktree ops; Connected MCP only.",
    descriptionBn: "Dev-time only; Connected MCP.",
    preferredSource: "connected",
    allowedSources: ["connected"],
    risk: "high_privilege",
    requiresApproval: true,
    suggestedTools: [
      { name: "session_create", sideEffecting: true },
      { name: "worktree_list", sideEffecting: false },
      { name: "worktree_ops", sideEffecting: true },
    ],
    configHints: ["Never expose to ordinary chat without Owner config."],
  },
] as const;

export function listCapabilityCategories(): CapabilityCategory[] {
  return CAPABILITY_CATEGORIES.map((category) => ({ ...category }));
}

export function getCapabilityCategory(id: string): CapabilityCategory | undefined {
  const normalized = id.trim().toLowerCase();
  return CAPABILITY_CATEGORIES.find((category) => category.id === normalized);
}

export const CAPABILITY_CATEGORY_COUNT = CAPABILITY_CATEGORIES.length;
