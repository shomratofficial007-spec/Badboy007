/**
 * Shared types for Badboy's built-in internal skills.
 *
 * Internal skills are first-party implementations wired into the Universal
 * Capability Layer. They never depend on an external MCP server, never embed
 * provider credentials, and follow the same SSRF/untrusted/approval rules as
 * declarative capabilities.
 */
import type { ApprovalRequiredError } from "../capabilityErrors.ts";

export const INTERNAL_SKILL_IDS = [
  "file_management",
  "web_information",
  "image_video_generation",
  "browser_control",
  "mini_app_development",
  "reverse_engineering",
  "pet_pack",
  "language_translation",
  "ui_design",
  "content_classification",
  "subagent",
  "session_worktree",
] as const;

export type InternalSkillId = (typeof INTERNAL_SKILL_IDS)[number];
export type InternalSkillRisk = "read_only" | "side_effect" | "high_privilege";

export interface InternalSkillInput {
  name: string;
  type: "string" | "number" | "boolean";
  required: boolean;
  /** Per-tool maximum character length for string inputs. */
  maxLength?: number;
  description?: string;
}

/**
 * Runtime configuration is read only from Worker bindings/secrets. No value
 * here is ever written to D1, logs, or API responses (only boolean status).
 */
export interface InternalSkillEnv {
  TOKEN_ENCRYPTION_KEY?: string;
  TAVILY_API_KEY?: string;
  SERPER_API_KEY?: string;
  NETLAS_API_KEY?: string;
  BREACH_DIRECTORY_API_KEY?: string;
  INTERNAL_IMAGE_VIDEO_ENDPOINT?: string;
  INTERNAL_IMAGE_VIDEO_TOKEN?: string;
  INTERNAL_TRANSLATION_ENDPOINT?: string;
  INTERNAL_TRANSLATION_TOKEN?: string;
  INTERNAL_DEVTOOLS_ENABLED?: string;
  INTERNAL_DEVTOOLS_WORKSPACE?: string;
}

export interface InternalSkillStatement {
  bind(...values: unknown[]): InternalSkillStatement;
  run<T = unknown>(): Promise<{ success: boolean; meta?: { changes?: number } }>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] | undefined }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
}

export interface InternalSkillDatabase {
  prepare(query: string): InternalSkillStatement;
}

export interface InternalSkillContext {
  env: InternalSkillEnv;
  fetcher: typeof fetch;
  approved: boolean;
  now: Date;
  ownerId?: string;
  db?: InternalSkillDatabase;
  /** Direct device execution hook (tests or an already-attached device). */
  device?: InternalDeviceBridge;
  /** Recursion guard for the internal sub-agent orchestrator. */
  depth: number;
}

export interface InternalDeviceDispatchResult {
  output: string;
}

/** Optional direct hook used by tests or an attached device runtime. */
export interface InternalDeviceBridge {
  dispatch(skillId: InternalSkillId, toolName: string, inputs: Record<string, unknown>): Promise<InternalDeviceDispatchResult>;
}

export interface InternalSkillToolResult {
  output: string;
  source?: string;
  raw?: unknown;
  /** True only for first-party deterministic output that is not external data. */
  trusted?: boolean;
}

export interface InternalSkillToolDefinition {
  name: string;
  label: string;
  description: string;
  sideEffecting: boolean;
  /** Optional override; the skill-level flag is still enforced when true. */
  requiresApproval?: boolean;
  inputs: InternalSkillInput[];
  execute(inputs: Record<string, unknown>, context: InternalSkillContext): Promise<InternalSkillToolResult>;
}

export interface InternalSkillDefinition {
  id: InternalSkillId;
  name: string;
  nameBn: string;
  description: string;
  risk: InternalSkillRisk;
  requiresApproval: boolean;
  /** Provider-backed skills report false until the Owner configures bindings. */
  configured(env: InternalSkillEnv): boolean;
  unconfiguredReason?: string;
  tools: InternalSkillToolDefinition[];
  notes?: string;
}

export interface InternalCapabilityInput {
  name: string;
  type: "string" | "number" | "boolean";
  required: boolean;
  maxLength?: number;
  description?: string;
}

export interface InternalCapabilityOperation {
  id: string;
  label: string;
  method: "INTERNAL";
  target: string;
  inputs: InternalCapabilityInput[];
  requiresApproval: boolean;
  sideEffecting: boolean;
  description?: string;
}

export interface InternalCapabilitySpec {
  skillId: InternalSkillId;
  name: string;
  description: string;
  inputs: InternalCapabilityInput[];
  steps: [];
  operations: InternalCapabilityOperation[];
  requiresApproval: boolean;
  risk: InternalSkillRisk;
}

export interface InternalSkillToolSummary {
  name: string;
  label: string;
  description: string;
  sideEffecting: boolean;
  requiresApproval: boolean;
  inputs: InternalSkillInput[];
}

export interface InternalSkillSummary {
  id: InternalSkillId;
  name: string;
  nameBn: string;
  description: string;
  risk: InternalSkillRisk;
  requiresApproval: boolean;
  configured: boolean;
  unconfiguredReason?: string;
  tools: InternalSkillToolSummary[];
  notes?: string;
}

export interface InternalSkillView extends InternalSkillSummary {
  enabled: boolean;
}

export type InternalSkillApprovalError = ApprovalRequiredError;
