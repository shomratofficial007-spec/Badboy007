/**
 * Registry of all 12 first-party internal skills.
 *
 * Ordering and ids match `capabilityCatalog.ts` so discovery, auto-skills and
 * the Universal Capability Layer never drift apart.
 */
import { INTERNAL_SKILL_IDS, type InternalSkillDefinition, type InternalSkillEnv, type InternalSkillId, type InternalSkillSummary } from "./types.ts";
import { fileManagementSkill } from "./fileManagement.ts";
import { webInformationSkill } from "./webInformation.ts";
import { imageVideoGenerationSkill } from "./imageVideoGeneration.ts";
import { browserControlSkill } from "./browserControl.ts";
import { miniAppDevelopmentSkill } from "./miniAppDevelopment.ts";
import { reverseEngineeringSkill } from "./reverseEngineering.ts";
import { petPackSkill } from "./petPack.ts";
import { languageTranslationSkill } from "./languageTranslation.ts";
import { uiDesignSkill } from "./uiDesign.ts";
import { contentClassificationSkill } from "./contentClassification.ts";
import { subagentSkill } from "./subagent.ts";
import { sessionWorktreeSkill } from "./sessionWorktree.ts";

const DEFINITIONS: Record<InternalSkillId, InternalSkillDefinition> = {
  file_management: fileManagementSkill,
  web_information: webInformationSkill,
  image_video_generation: imageVideoGenerationSkill,
  browser_control: browserControlSkill,
  mini_app_development: miniAppDevelopmentSkill,
  reverse_engineering: reverseEngineeringSkill,
  pet_pack: petPackSkill,
  language_translation: languageTranslationSkill,
  ui_design: uiDesignSkill,
  content_classification: contentClassificationSkill,
  subagent: subagentSkill,
  session_worktree: sessionWorktreeSkill,
};

export const INTERNAL_SKILLS: readonly InternalSkillDefinition[] = INTERNAL_SKILL_IDS.map((id) => {
  const definition = DEFINITIONS[id];
  if (!definition || definition.id !== id) {
    throw new Error(`Internal skill definition missing for ${id}`);
  }
  return definition;
});

const ALIASES: Record<InternalSkillId, string[]> = {
  file_management: ["files", "file manager", "ফাইল"],
  web_information: ["web", "web search", "research", "ওয়েব"],
  image_video_generation: ["image", "video", "media generation", "ছবি", "ভিডিও"],
  browser_control: ["browser", "ব্রাউজার"],
  mini_app_development: ["mini app", "mini apps", "mini app developer", "mini_app_developer_mcp", "মিনি অ্যাপ"],
  reverse_engineering: ["reverse engineering", "apk analyzer", "extension_rea", "re",
    "রিভার্স ইঞ্জিনিয়ারিং"],
  pet_pack: ["pet", "pet pack", "pet_mcp", "floating pet", "পেট"],
  language_translation: ["translation", "translate", "language", "language_mcp", "অনুবাদ", "ভাষা"],
  ui_design: ["ui", "design", "ui designer", "ইউআই ডিজাইন"],
  content_classification: ["classification", "classifier", "content classifier", "শ্রেণীবিভাগ"],
  subagent: ["sub agent", "sub-agent", "সাবএজেন্ট", "সাব-এজেন্ট"],
  session_worktree: ["worktree", "session worktree", "session", "সেশন", "ওয়ার্কট্রি"],
};

function normalizeKey(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s_\-./]+/g, "");
}

const LOOKUP = new Map<string, InternalSkillDefinition>();
for (const skill of INTERNAL_SKILLS) {
  for (const candidate of [skill.id, skill.name, skill.nameBn, ...(ALIASES[skill.id] ?? [])]) {
    const key = normalizeKey(candidate);
    if (key && !LOOKUP.has(key)) LOOKUP.set(key, skill);
  }
}

export function getInternalSkill(id: string): InternalSkillDefinition | undefined {
  const normalized = id.trim().toLowerCase() === id.trim() && INTERNAL_SKILL_IDS.includes(id as InternalSkillId)
    ? (id as InternalSkillId)
    : INTERNAL_SKILL_IDS.find((candidate) => candidate === id.trim().toLowerCase());
  return normalized ? DEFINITIONS[normalized] : undefined;
}

export function isInternalSkillId(value: unknown): value is InternalSkillId {
  return typeof value === "string" && (INTERNAL_SKILL_IDS as readonly string[]).includes(value);
}

/** Match a parsed intent provider (category id, display name, Bangla name or alias). */
export function findInternalSkillByProvider(provider: string): InternalSkillDefinition | undefined {
  const key = normalizeKey(provider);
  if (!key) return undefined;
  return LOOKUP.get(key);
}

export function toInternalSkillSummary(
  skill: InternalSkillDefinition,
  env: InternalSkillEnv,
): InternalSkillSummary {
  const configured = skill.configured(env);
  return {
    id: skill.id,
    name: skill.name,
    nameBn: skill.nameBn,
    description: skill.description,
    risk: skill.risk,
    requiresApproval: skill.requiresApproval,
    configured,
    ...(configured ? {} : { unconfiguredReason: skill.unconfiguredReason ?? "Explicit configuration is required on the Worker." }),
    tools: skill.tools.map((tool) => ({
      name: tool.name,
      label: tool.label,
      description: tool.description,
      sideEffecting: tool.sideEffecting,
      requiresApproval: skill.requiresApproval || tool.sideEffecting || tool.requiresApproval === true,
      inputs: tool.inputs.map((input) => ({ ...input })),
    })),
    ...(skill.notes ? { notes: skill.notes } : {}),
  };
}
