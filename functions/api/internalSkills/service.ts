/**
 * Internal skill execution service: validation, settings, approval
 * enforcement, untrusted-output framing and internal capability specs.
 */
import { ApprovalRequiredError } from "../capabilityErrors.ts";
import { looksLikeInjection, wrapUntrusted } from "../capabilityFraming.ts";
import { enqueueInternalSkillJob } from "./bridge.ts";
import { getInternalSkill, INTERNAL_SKILLS, isInternalSkillId, toInternalSkillSummary } from "./registry.ts";
import { listInternalSkillEnabledMap } from "./settings.ts";
import { MAX_STRING_INPUT, validateToolInputs } from "./validation.ts";
import type {
  InternalCapabilityInput,
  InternalCapabilityOperation,
  InternalCapabilitySpec,
  InternalSkillContext,
  InternalSkillDatabase,
  InternalSkillDefinition,
  InternalSkillEnv,
  InternalSkillId,
  InternalSkillToolDefinition,
  InternalSkillToolResult,
  InternalSkillView,
} from "./types.ts";

export function internalToolRequiresApproval(
  skill: InternalSkillDefinition,
  tool: InternalSkillToolDefinition,
): boolean {
  return skill.requiresApproval || tool.requiresApproval === true || tool.sideEffecting;
}

export function internalSkillTool(skill: InternalSkillDefinition, toolName: string): InternalSkillToolDefinition | undefined {
  return skill.tools.find((tool) => tool.name === toolName);
}

function toCapabilityInput(input: InternalSkillToolDefinition["inputs"][number]): InternalCapabilityInput {
  return {
    name: input.name,
    type: input.type,
    required: input.required,
    ...(input.type === "string" ? { maxLength: input.maxLength ?? MAX_STRING_INPUT } : {}),
    ...(input.description ? { description: input.description } : {}),
  };
}

function toInternalCapabilityOperation(
  skill: InternalSkillDefinition,
  tool: InternalSkillToolDefinition,
): InternalCapabilityOperation {
  return {
    id: tool.name,
    label: tool.label,
    method: "INTERNAL",
    target: `internal:${skill.id}/${tool.name}`,
    inputs: tool.inputs.map(toCapabilityInput),
    requiresApproval: internalToolRequiresApproval(skill, tool),
    sideEffecting: tool.sideEffecting,
    ...(tool.description ? { description: tool.description } : {}),
  };
}

export function buildInternalCapabilitySpec(skillId: InternalSkillId): InternalCapabilitySpec {
  const skill = getInternalSkill(skillId);
  if (!skill) throw new Error(`Unknown internal skill: ${skillId}`);
  return {
    skillId: skill.id,
    name: `${skill.name} (Internal)`,
    description: skill.description.slice(0, 300),
    inputs: [],
    steps: [],
    operations: skill.tools.map((tool) => toInternalCapabilityOperation(skill, tool)),
    requiresApproval: skill.requiresApproval,
    risk: skill.risk,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validateInternalInputList(raw: unknown, expected: InternalSkillToolDefinition["inputs"], message: string): InternalCapabilityInput[] {
  if (!Array.isArray(raw) || raw.length > 16) throw new Error(message);
  const expectedByName = new Map(expected.map((input) => [input.name, input]));
  if (raw.length !== expected.length) throw new Error(message);
  const seen = new Set<string>();
  const normalized: InternalCapabilityInput[] = [];
  for (const entry of raw) {
    const record = isRecord(entry) ? entry : null;
    if (!record || typeof record.name !== "string" || !/^[a-z][a-z0-9_]*$/.test(record.name)) throw new Error(message);
    if (seen.has(record.name)) throw new Error(message);
    seen.add(record.name);
    const expectedInput = expectedByName.get(record.name);
    if (!expectedInput) throw new Error(message);
    if (record.type !== expectedInput.type || record.required !== expectedInput.required) throw new Error(message);
    if (record.description !== undefined && typeof record.description !== "string") throw new Error(message);
    normalized.push({
      name: expectedInput.name,
      type: expectedInput.type,
      required: expectedInput.required,
      ...(expectedInput.type === "string" ? { maxLength: expectedInput.maxLength ?? MAX_STRING_INPUT } : {}),
      ...(expectedInput.description ? { description: expectedInput.description } : {}),
    });
  }
  return normalized;
}

export function validateInternalCapabilitySpec(value: unknown): InternalCapabilitySpec {
  if (!isRecord(value)) throw new Error("Internal capability spec must be an object.");
  if (typeof value.skillId !== "string" || !isInternalSkillId(value.skillId)) {
    throw new Error("Internal capability skillId is invalid.");
  }
  const skill = getInternalSkill(value.skillId);
  if (!skill) throw new Error("Unknown internal skill.");
  if (typeof value.name !== "string" || !value.name.trim() || value.name.length > 80) {
    throw new Error("Capability name is invalid.");
  }
  if (typeof value.description !== "string" || !value.description.trim() || value.description.length > 300) {
    throw new Error("Capability description is invalid.");
  }
  if (value.risk !== undefined && value.risk !== skill.risk) throw new Error("Internal capability risk does not match the skill.");
  if (value.requiresApproval !== undefined && value.requiresApproval !== skill.requiresApproval) {
    throw new Error("Internal capability approval requirement does not match the skill.");
  }
  if (value.inputs !== undefined && (!Array.isArray(value.inputs) || value.inputs.length > 0)) {
    throw new Error("Internal capability operations carry their own inputs.");
  }
  if (value.steps !== undefined && (!Array.isArray(value.steps) || value.steps.length > 0)) {
    throw new Error("Internal capability spec must not declare executable steps.");
  }
  const rawOperations = value.operations === undefined ? skill.tools.map((tool) => ({ id: tool.name })) : value.operations;
  if (!Array.isArray(rawOperations) || rawOperations.length < 1 || rawOperations.length > 20) {
    throw new Error("Internal capability operations must contain 1-20 tools.");
  }
  const seen = new Set<string>();
  const operations: InternalCapabilityOperation[] = [];
  for (const entry of rawOperations) {
    const record = isRecord(entry) ? entry : null;
    if (!record || typeof record.id !== "string") throw new Error("Internal capability operation id is invalid.");
    if (seen.has(record.id)) throw new Error("Internal capability operation ids must be unique.");
    seen.add(record.id);
    const tool = internalSkillTool(skill, record.id);
    if (!tool) throw new Error("Internal capability operation is not a tool of this skill.");
    const target = `internal:${skill.id}/${tool.name}`;
    if (record.method !== undefined && record.method !== "INTERNAL") throw new Error("Internal capability operation method is invalid.");
    if (record.target !== undefined && record.target !== target) throw new Error("Internal capability operation target is invalid.");
    if (record.label !== undefined && record.label !== tool.label) throw new Error("Internal capability operation label is invalid.");
    if (record.inputs !== undefined) {
      validateInternalInputList(record.inputs, tool.inputs, "Internal capability operation inputs are invalid.");
    }
    operations.push(toInternalCapabilityOperation(skill, tool));
  }
  return {
    skillId: skill.id,
    name: value.name.trim(),
    description: value.description.trim(),
    inputs: [],
    steps: [],
    operations,
    requiresApproval: skill.requiresApproval,
    risk: skill.risk,
  };
}

export interface InternalRunOptions {
  env: InternalSkillEnv;
  db?: InternalSkillDatabase;
  ownerId?: string;
  approved: boolean;
  fetcher?: typeof fetch;
  now?: Date;
  depth?: number;
  device?: InternalSkillContext["device"];
}

export async function runInternalSkillTool(
  skillId: InternalSkillId,
  toolName: string,
  inputs: Record<string, unknown>,
  options: InternalRunOptions,
): Promise<{ tool: string; output: string; source?: string; trusted: boolean }> {
  const skill = getInternalSkill(skillId);
  if (!skill) throw new Error("Unknown internal skill.");
  const tool = internalSkillTool(skill, toolName);
  if (!tool) throw new Error("Unknown internal skill tool.");

  if (options.db && options.ownerId) {
    const rows = await options.db.prepare(
      `SELECT enabled FROM internal_skill_settings WHERE owner_id = ? AND skill_id = ? LIMIT 1`,
    ).bind(options.ownerId, skill.id).first<{ enabled: number }>();
    if (rows && rows.enabled === 0) {
      throw new Error("This internal skill is disabled by the Owner & user in Capabilities settings.");
    }
  }

  if (!skill.configured(options.env)) {
    throw new Error(skill.unconfiguredReason ?? "This internal skill is not configured on this server.");
  }

  const needsApproval = internalToolRequiresApproval(skill, tool);
  if (needsApproval && !options.approved) {
    throw new ApprovalRequiredError("This internal skill tool may change state and requires Owner & user approval.");
  }

  validateToolInputs(tool, inputs);

  const context: InternalSkillContext = {
    env: options.env,
    fetcher: options.fetcher ?? fetch,
    approved: options.approved,
    now: options.now ?? new Date(),
    ownerId: options.ownerId,
    db: options.db,
    device: options.device,
    depth: options.depth ?? 0,
  };

  let result: InternalSkillToolResult;
  try {
    result = await tool.execute(inputs, context);
  } catch (error) {
    if (error instanceof ApprovalRequiredError) throw error;
    throw error;
  }
  if (!result || typeof result.output !== "string") {
    throw new Error("Internal skill returned an invalid result.");
  }
  const source = result.source ?? `internal:${skill.id}/${tool.name}`;
  const trusted = result.trusted === true;
  const output = trusted
    ? result.output.slice(0, 20_000)
    : wrapUntrusted(result.output, source);
  return { tool: tool.name, output, ...(source ? { source } : {}), trusted };
}

export async function runInternalCapabilitySpec(
  spec: InternalCapabilitySpec,
  toolName: string,
  inputs: Record<string, unknown>,
  options: InternalRunOptions,
): Promise<{ tool: string; output: string; source?: string }> {
  const skill = getInternalSkill(spec.skillId);
  if (!skill) throw new Error("Unknown internal skill.");
  const operation = spec.operations.find((entry) => entry.id === toolName);
  if (!operation) throw new Error("Unknown internal capability operation.");
  const result = await runInternalSkillTool(spec.skillId, toolName, inputs, options);
  return { tool: result.tool, output: result.output, ...(result.source ? { source: result.source } : {}) };
}

export async function listInternalSkillViews(
  env: InternalSkillEnv,
  db?: InternalSkillDatabase,
  ownerId?: string,
): Promise<InternalSkillView[]> {
  let enabledMap: Record<string, boolean> = {};
  if (db && ownerId) {
    try {
      enabledMap = await listInternalSkillEnabledMap(db, ownerId);
    } catch {
      // Reading settings must not make discovery unusable (for example before
      // a local test DB has migrated); defaults are enabled.
      enabledMap = {};
    }
  }
  return INTERNAL_SKILLS.map((skill) => ({
    ...toInternalSkillSummary(skill, env),
    enabled: enabledMap[skill.id] !== false,
  }));
}

export async function getInternalSkillView(
  skillId: InternalSkillId,
  env: InternalSkillEnv,
  db?: InternalSkillDatabase,
  ownerId?: string,
): Promise<InternalSkillView | null> {
  const views = await listInternalSkillViews(env, db, ownerId);
  return views.find((view) => view.id === skillId) ?? null;
}

/** Helper used by resolveCapability to enqueue device work without immediate execution. */
export async function queueInternalDeviceJob(
  db: InternalSkillDatabase,
  ownerId: string,
  skillId: InternalSkillId,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ id: string; status: "queued" | "running" | "completed" | "failed" }> {
  return enqueueInternalSkillJob(db, ownerId, skillId, toolName, args);
}

export { looksLikeInjection, wrapUntrusted };
