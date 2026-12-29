/**
 * Built-in Capability Category Catalog (Badboy007).
 *
 * Metadata-only registry of the 12 capability categories. Every category is
 * implemented as a first-party Badboy internal skill by default, while the
 * existing Universal Capability Layer cascade (Connected MCP → Adapter) stays
 * available when the Owner explicitly supplies an endpoint or adapter.
 *
 * Security:
 * - No endpoints, credentials, or executable code in catalog metadata.
 * - Side-effecting and high-privilege categories are approval-required.
 * - `preferredSource` and `allowedSources` mirror sources resolveCapability
 *   can actually register; unimplemented `synthesized` is not advertised.
 */

export type CapabilityRisk = "read_only" | "side_effect" | "high_privilege";
export type CapabilitySourceType = "internal" | "connected" | "adapter" | "synthesized";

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
  /** Sources this category truly supports in resolveCapability. */
  allowedSources: CapabilitySourceType[];
  risk: CapabilityRisk;
  /** Always true for side_effect / high_privilege. */
  requiresApproval: boolean;
  /** Built-in internal tool names (also accepted as Connected MCP tool hints). */
  suggestedTools: CapabilityCategoryTool[];
  /** Optional owner-facing configuration hints (never credentials). */
  configHints: string[];
  /** Notes for Owner / developers. */
  notes?: string;
}

type ToolSeed = readonly [name: string, sideEffecting: boolean, description?: string];

/** Builds one catalog entry from compact positional metadata. */
function category(
  id: string,
  namePair: readonly [string, string],
  descriptionPair: readonly [string, string],
  risk: CapabilityRisk,
  requiresApproval: boolean,
  toolSeeds: readonly ToolSeed[],
  configHints: string[],
  notes?: string,
): CapabilityCategory {
  return {
    id,
    name: namePair[0],
    nameBn: namePair[1],
    description: descriptionPair[0],
    descriptionBn: descriptionPair[1],
    preferredSource: "internal",
    allowedSources: ["internal", "connected", "adapter"],
    risk,
    requiresApproval,
    suggestedTools: toolSeeds.map(([name, sideEffecting, description]) => ({
      name,
      sideEffecting,
      ...(description === undefined ? {} : { description }),
    })),
    configHints,
    ...(notes ? { notes } : {}),
  };
}

/**
 * Canonical ordered catalog of the 12 categories.
 * Stable ids are intentional so UI, internal skill registry, and tests agree.
 */
export const CAPABILITY_CATEGORIES: readonly CapabilityCategory[] = [
  category(
    "file_management",
    ["File Management", "ফাইল পরিচালনা"],
    [
      "Read, write, edit, search (grep), match paths (glob), and access a sandboxed device workspace through Badboy's built-in internal skill.",
      "পড়া, লেখা, সম্পাদনা, টেক্সট খোঁজা (grep), নাম খোঁজা (glob) এবং সীমিত ডিভাইস ফাইল অ্যাক্সেস — Badboy-র নিজস্ব internal skill দিয়ে।",
    ],
    "high_privilege",
    true,
    [
      ["list_files", false, "List Worker workspace files"],
      ["read", false, "Read a workspace file"],
      ["write", true, "Create or overwrite a workspace file"],
      ["edit", true, "Replace text in a workspace file"],
      ["grep", false, "Search text in workspace files"],
      ["glob", false, "Match workspace paths by pattern"],
      ["device_list_files", false, "List sandboxed device files"],
      ["device_read_file", false, "Read a sandboxed device file"],
    ],
    [
      "Works out of the box; writes/edits and every tool require Owner & user approval.",
      "Shell execution is not offered by the internal skill; use an explicitly connected dev tool when needed.",
    ],
    "Worker workspace lives in D1 (owner-scoped); device files stay inside the app sandbox.",
  ),
  category(
    "web_information",
    ["Web & Information Gathering", "ওয়েব ও তথ্য সংগ্রহ"],
    [
      "Web search and public page fetch/extract with the shared SSRF guard; external text is framed as untrusted data.",
      "ওয়েব সার্চ ও পাবলিক পেজ ফেচ/এক্সট্র্যাক্ট — শেয়ার্ড SSRF গার্ডসহ; বাইরের লেখা untrusted ডেটা হিসেবে মোড়ানো হয়।",
    ],
    "read_only",
    false,
    [
      ["websearch", false, "Search public web sources"],
      ["webfetch", false, "Fetch and extract a public page"],
      ["open_page", false, "Open a public page and return text"],
    ],
    [
      "webfetch/open_page work without extra configuration.",
      "websearch uses the server-side search provider bindings when configured; otherwise it reports that web search is unavailable.",
    ],
    "Every outbound URL passes the shared https-only SSRF guard and results are wrapped as untrusted data.",
  ),
  category(
    "image_video_generation",
    ["Image & Video Generation", "ছবি ও ভিডিও তৈরি"],
    [
      "Generate images or short videos through the built-in internal skill backed by an Owner-configured provider endpoint.",
      "Owner-কনফিগার করা প্রোভাইডার endpoint দিয়ে Badboy-র internal skill-এ ছবি বা ভিডিও তৈরি।",
    ],
    "side_effect",
    true,
    [
      ["generate_image", true, "Create an image from a prompt"],
      ["generate_video", true, "Create a short video from a prompt"],
    ],
    [
      "Provider-backed skill: reported unconfigured until the Owner sets the server-side endpoint bindings.",
      "Cost-bearing calls require Owner & user approval and outbound rate limits; credentials never enter D1 or specs.",
    ],
  ),
  category(
    "browser_control",
    ["Browser Control", "ব্রাউজার নিয়ন্ত্রণ"],
    [
      "Open, read, click, fill and capture pages in Badboy's in-app browser through the authenticated device bridge.",
      "Badboy-র ইন-অ্যাপ ব্রাউজারে পেজ খোলা, পড়া, ক্লিক, ফর্ম পূরণ ও স্ক্রিনশট — ডিভাইস ব্রিজের মাধ্যমে।",
    ],
    "high_privilege",
    true,
    [
      ["browser_open", true, "Open a public https page"],
      ["browser_read", false, "Read visible page text"],
      ["browser_click", true, "Click an element"],
      ["browser_fill", true, "Fill a form field"],
      ["browser_screenshot", false, "Capture the page"],
    ],
    [
      "Needs the Badboy app's device bridge to be signed in.",
      "URLs are public https-only via the SSRF guard; every action requires Owner & user approval.",
    ],
  ),
  category(
    "mini_app_development",
    ["Mini-App Development", "মিনি অ্যাপ তৈরি"],
    [
      "Create, validate, run, sign and install local Badboy mini-apps in the app's own sandbox through the device bridge.",
      "ডিভাইস ব্রিজের মাধ্যমে Badboy-র নিজস্ব স্যান্ডবক্সে মিনি-অ্যাপ তৈরি, যাচাই, চালানো, সাইন ও ইনস্টল।",
    ],
    "high_privilege",
    true,
    [
      ["mini_app_create", true],
      ["mini_app_validate", false],
      ["mini_app_run", true],
      ["mini_app_sign", true],
      ["mini_app_install", true],
    ],
    [
      "All actions require Owner & user approval.",
      "Signing uses a device-held key; installation targets Badboy's local mini-app sandbox, not the Android package installer.",
    ],
  ),
  category(
    "reverse_engineering",
    ["Reverse Engineering", "রিভার্স ইঞ্জিনিয়ারিং"],
    [
      "Static metadata/package analyzer on the Worker plus bounded sandbox package inspection on the device.",
      "Worker-এ স্ট্যাটিক মেটাডেটা/প্যাকেজ বিশ্লেষণ এবং ডিভাইসে সীমাবদ্ধ স্যান্ডবক্স প্যাকেজ পরিদর্শন।",
    ],
    "high_privilege",
    true,
    [
      ["analyze_metadata", false, "Analyze manifest/text metadata"],
      ["inspect_package_file", false, "Inspect a sandboxed package file"],
    ],
    [
      "No external extension is required; analysis is static and never executes the package.",
      "Output is untrusted data; actions require Owner & user approval.",
    ],
  ),
  category(
    "pet_pack",
    ["Pet Pack", "পেট প্যাক"],
    [
      "Generate local pixel-art/SVG/PNG/GIF pet assets and control Badboy's floating assistant through the device bridge.",
      "লোকাল পিক্সেল-আর্ট/SVG/PNG/GIF পেট অ্যাসেট তৈরি ও Badboy-র ফ্লোটিং অ্যাসিস্ট্যান্ট নিয়ন্ত্রণ।",
    ],
    "side_effect",
    true,
    [
      ["pet_generate", true, "Generate a pet asset from a pixel grid"],
      ["pet_set_pack", true, "Select an active local pet pack"],
      ["pet_show", true],
      ["pet_hide", true],
    ],
    [
      "Assets stay in the app sandbox; floating overlay needs Android overlay permission.",
      "All tools require Owner & user approval.",
    ],
  ),
  category(
    "language_translation",
    ["Language / Interface Translation", "ভাষা অনুবাদ"],
    [
      "Detect language and translate UI/interface text via an Owner-configured adapter or the built-in English/Bangla dictionary fallback.",
      "Owner-কনফিগার করা adapter অথবা বিল্ট-ইন বাংলা/ইংরেজি অভিধান ফলব্যাক দিয়ে ভাষা শনাক্ত ও অনুবাদ।",
    ],
    "read_only",
    false,
    [
      ["translate_text", false, "Translate text"],
      ["language_detect", false, "Detect language/script"],
    ],
    [
      "Built-in fallback works for English <-> Bangla and preserves placeholders/markup.",
      "Configure the server-side translation endpoint bindings for broader language pairs.",
    ],
  ),
  category(
    "ui_design",
    ["UI Design", "ইউআই ডিজাইন"],
    [
      "Generate a design spec and frontend code scaffold (HTML, React, React Native) at design time.",
      "ডিজাইন-টাইমে ডিজাইন স্পেক ও ফ্রন্টএন্ড কোড স্ক্যাফোল্ড (HTML, React, React Native) তৈরি।",
    ],
    "side_effect",
    true,
    [
      ["stitch_design", false, "Generate UI design spec"],
      ["stitch_export_code", false, "Export UI code scaffold"],
    ],
    [
      "Design-time text only; generated code is never executed by the Worker.",
      "Promotion to production follows the normal Owner PR process; tools require Owner & user approval.",
    ],
  ),
  category(
    "content_classification",
    ["Content Classification", "কনটেন্ট শ্রেণীবিভাগ"],
    [
      "Label/tag text, yes/no decisions, and simple ratings with the built-in deterministic rule classifier.",
      "বিল্ট-ইন ডিটারমিনিস্টিক রুল ক্লাসিফায়ার দিয়ে টেক্সট লেবেল/ট্যাগ, হ্যাঁ/না সিদ্ধান্ত ও সাধারণ রেটিং।",
    ],
    "read_only",
    false,
    [
      ["classify", false, "Classify text into labels"],
      ["label_text", false, "Extract topical tags"],
      ["rate_content", false, "Return a heuristic 1-5 content rating"],
    ],
    ["Works out of the box with no external provider; results are honest deterministic heuristics."],
  ),
  category(
    "subagent",
    ["Sub-agent", "সাবএজেন্ট"],
    [
      "Bounded internal multi-step research orchestrator with plan, source gathering and deterministic summary — isolated from normal Chat/Voice routing.",
      "সীমাবদ্ধ internal মাল্টি-স্টেপ রিসার্চ অর্কেস্ট্রেটর: পরিকল্পনা, উৎস সংগ্রহ ও ডিটারমিনিস্টিক সারাংশ।",
    ],
    "side_effect",
    true,
    [
      ["subagent_run", true, "Run a bounded research task"],
      ["subagent_status", false, "Report orchestrator bounds and search status"],
    ],
    [
      "No hidden external sub-agent is called.",
      "Uses public https sources through the shared guard; requires Owner & user approval.",
    ],
  ),
  category(
    "session_worktree",
    ["Session & Worktree Management", "সেশন ও ওয়ার্কট্রি পরিচালনা"],
    [
      "Developer session registry and safe worktree planning; enabled only by explicit Owner Worker configuration.",
      "ডেভেলপার সেশন রেজিস্ট্রি ও নিরাপদ ওয়ার্কট্রি পরিকল্পনা — শুধু Owner-এর স্পষ্ট Worker কনফিগারেশনে চালু।",
    ],
    "high_privilege",
    true,
    [
      ["session_create", true],
      ["worktree_list", false],
      ["worktree_ops", true],
    ],
    [
      "Reported unconfigured until the Owner explicitly enables internal dev tools on the Worker.",
      "Stores session metadata in D1 and produces plans only; never runs git or shell from the Worker.",
    ],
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
