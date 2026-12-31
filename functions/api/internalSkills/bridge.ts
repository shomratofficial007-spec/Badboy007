/**
 * Durable Worker <-> device bridge for internal skills that need device-only
 * capabilities (browser WebView control, sandboxed files, mini-app storage,
 * package inspection, pet assets/floating pet).
 *
 * The Worker never reaches the phone directly. It enqueues a job in D1; the
 * authenticated app polls `/api/internal-skills/jobs/next`, executes the
 * matching device handler locally, and posts the bounded result back.
 */
import {
  INTERNAL_JOB_MAX_ARGS_CHARS,
  INTERNAL_JOB_MAX_RESULT_CHARS,
} from "./limits.ts";
import { createJobSecretProtector } from "./jobSecrets.ts";
import type { JobSecretProtector } from "./jobSecrets.ts";
import type {
  InternalDeviceDispatchResult,
  InternalSkillContext,
  InternalSkillDatabase,
  InternalSkillId,
} from "./types.ts";

export { INTERNAL_JOB_MAX_ARGS_CHARS, INTERNAL_JOB_MAX_RESULT_CHARS };

export type InternalJobStatus = "queued" | "running" | "completed" | "failed";

export interface InternalSkillJobRow {
  job_id: string;
  owner_id: string;
  skill_id: string;
  tool_name: string;
  args: string;
  status: InternalJobStatus;
  result: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface InternalSkillJobView {
  id: string;
  skillId: string;
  tool: string;
  args: Record<string, unknown>;
  status: InternalJobStatus;
  result: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

function hasOwner(ownerId: unknown): ownerId is string {
  return typeof ownerId === "string" && ownerId.trim().length > 0 && ownerId.length <= 256;
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to an empty object: corrupt args never crash job listing.
  }
  return {};
}

const REDACTED_ARG_VALUE = "[REDACTED]";

function isSensitiveArgTool(skillId: string, toolName: string): boolean {
  return skillId === "browser_control" && toolName === "browser_fill";
}

/** Browser form fills may contain passwords; never retain or expose their text. */
function redactArgs(skillId: string, toolName: string, args: Record<string, unknown>): Record<string, unknown> {
  if (!isSensitiveArgTool(skillId, toolName)) return args;
  const copy = { ...args };
  if (typeof copy.text === "string") copy.text = REDACTED_ARG_VALUE;
  delete copy.textEncrypted;
  delete copy.secretFields;
  return copy;
}

function scrubSensitiveText(value: string | null, args: Record<string, unknown>): string | null {
  if (value === null) return null;
  const secret = args.text;
  if (typeof secret !== "string" || secret.length === 0 || secret === REDACTED_ARG_VALUE) return value;
  return value.split(secret).join(REDACTED_ARG_VALUE);
}

export async function enqueueInternalSkillJob(
  db: InternalSkillDatabase,
  ownerId: string,
  skillId: InternalSkillId,
  toolName: string,
  args: Record<string, unknown>,
  options: { secretProtector?: JobSecretProtector } = {},
): Promise<{ id: string; status: InternalJobStatus }> {
  if (!hasOwner(ownerId)) throw new Error("Verified owner identity is required.");
  if (!/^[a-z][a-z0-9_]{0,80}$/.test(toolName)) throw new Error("Internal skill tool name is invalid.");
  const protector = options.secretProtector;
  let encodedArgs: string;
  if (isSensitiveArgTool(skillId, toolName)) {
    if (!protector) {
      throw new Error("Secret encryption is not configured; browser_fill cannot be queued without TOKEN_ENCRYPTION_KEY.");
    }
    const plaintext = typeof args.text === "string" ? args.text : "";
    const ciphertext = await protector.encrypt(plaintext);
    encodedArgs = JSON.stringify({ ...args, text: REDACTED_ARG_VALUE, textEncrypted: ciphertext, secretFields: ["text"] });
  } else {
    encodedArgs = JSON.stringify(args ?? {});
  }
  if (encodedArgs.length > INTERNAL_JOB_MAX_ARGS_CHARS) {
    throw new Error(`Internal skill job arguments must be ${INTERNAL_JOB_MAX_ARGS_CHARS} characters or fewer.`);
  }
  const now = new Date().toISOString();
  const jobId = crypto.randomUUID();
  const result = await db.prepare(
    `INSERT INTO internal_skill_jobs (job_id, owner_id, skill_id, tool_name, args, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)`,
  ).bind(jobId, ownerId, skillId, toolName, encodedArgs, now, now).run();
  if (!result.success || (result.meta?.changes ?? 0) !== 1) {
    throw new Error("Internal skill job could not be queued.");
  }
  return { id: jobId, status: "queued" };
}

export async function getInternalSkillJob(
  db: InternalSkillDatabase,
  ownerId: string,
  jobId: string,
): Promise<InternalSkillJobView | null> {
  if (!hasOwner(ownerId) || !jobId) return null;
  const row = await db.prepare(
    `SELECT job_id, owner_id, skill_id, tool_name, args, status, result, error, created_at, updated_at
     FROM internal_skill_jobs WHERE job_id = ? AND owner_id = ? LIMIT 1`,
  ).bind(jobId, ownerId).first<InternalSkillJobRow>();
  if (!row) return null;
  return {
    id: row.job_id,
    skillId: row.skill_id as InternalSkillId,
    tool: row.tool_name,
    args: redactArgs(row.skill_id, row.tool_name, parseArgs(row.args)),
    status: row.status,
    result: row.result,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function claimNextInternalSkillJob(
  db: InternalSkillDatabase,
  ownerId: string,
  options: { secretProtector?: JobSecretProtector } = {},
): Promise<{
  id: string;
  skillId: InternalSkillId;
  tool: string;
  args: Record<string, unknown>;
} | null> {
  if (!hasOwner(ownerId)) return null;
  const now = new Date().toISOString();
  const row = await db.prepare(
    `SELECT job_id, owner_id, skill_id, tool_name, args, status, result, error, created_at, updated_at
     FROM internal_skill_jobs
     WHERE owner_id = ? AND status = 'queued'
     ORDER BY created_at ASC, job_id ASC
     LIMIT 1`,
  ).bind(ownerId).first<InternalSkillJobRow>();
  if (!row) return null;
  const claimed = await db.prepare(
    `UPDATE internal_skill_jobs SET status = 'running', updated_at = ?
     WHERE job_id = ? AND owner_id = ? AND status = 'queued'`,
  ).bind(now, row.job_id, ownerId).run();
  if (!claimed.success || (claimed.meta?.changes ?? 0) !== 1) return null;
  const protector = options.secretProtector;
  let jobArgs = parseArgs(row.args);
  if (isSensitiveArgTool(row.skill_id, row.tool_name) && protector && typeof jobArgs.textEncrypted === "string") {
    const plaintext = await protector.decrypt(jobArgs.textEncrypted);
    if (plaintext !== null) {
      jobArgs = { ...jobArgs, text: plaintext };
      delete jobArgs.textEncrypted;
      delete jobArgs.secretFields;
    } else {
      jobArgs = redactArgs(row.skill_id, row.tool_name, jobArgs);
    }
  }
  return {
    id: row.job_id,
    skillId: row.skill_id as InternalSkillId,
    tool: row.tool_name,
    args: jobArgs,
  };
}

export interface InternalJobResultInput {
  ok: boolean;
  output?: string;
  error?: string;
}

export async function completeInternalSkillJob(
  db: InternalSkillDatabase,
  ownerId: string,
  jobId: string,
  input: InternalJobResultInput,
  options: { secretProtector?: JobSecretProtector } = {},
): Promise<{ id: string; status: InternalJobStatus }> {
  if (!hasOwner(ownerId)) throw new Error("Verified owner identity is required.");
  const row = await db.prepare(
    `SELECT job_id, owner_id, skill_id, tool_name, args, status, result, error, created_at, updated_at
     FROM internal_skill_jobs WHERE job_id = ? AND owner_id = ? LIMIT 1`,
  ).bind(jobId, ownerId).first<InternalSkillJobRow>();
  if (!row) {
    const error = new Error("Internal skill job not found.");
    (error as Error & { code?: string }).code = "NOT_FOUND";
    throw error;
  }
  if (row.status === "completed" || row.status === "failed") {
    const error = new Error("Internal skill job already finished.");
    (error as Error & { status?: string }).status = row.status;
    throw error;
  }
  const protector = options.secretProtector;
  const rawArgs = parseArgs(row.args);
  let secret: string | null | undefined;
  if (isSensitiveArgTool(row.skill_id, row.tool_name) && protector && typeof rawArgs.textEncrypted === "string") {
    secret = await protector.decrypt(rawArgs.textEncrypted);
  }
  const scrubArgs = { ...rawArgs, text: secret ?? REDACTED_ARG_VALUE };
  const status: InternalJobStatus = input.ok ? "completed" : "failed";
  const output = input.ok && typeof input.output === "string"
    ? scrubSensitiveText(input.output.slice(0, INTERNAL_JOB_MAX_RESULT_CHARS), scrubArgs)
    : null;
  const errorText = !input.ok
    ? scrubSensitiveText(
        typeof input.error === "string" && input.error.trim() ? input.error.trim().slice(0, 2_000) : "Device handler failed.",
        scrubArgs,
      )
    : null;
  const storedArgs = JSON.stringify(redactArgs(row.skill_id, row.tool_name, rawArgs));
  const now = new Date().toISOString();
  const updated = await db.prepare(
    `UPDATE internal_skill_jobs
     SET status = ?, result = ?, error = ?, args = ?, updated_at = ?
     WHERE job_id = ? AND owner_id = ?`,
  ).bind(status, output, errorText, storedArgs, now, jobId, ownerId).run();
  if (!updated.success) throw new Error("Internal skill job result could not be stored.");
  return { id: jobId, status };
}

/**
 * Dispatch a device-backed tool either through an already-attached bridge
 * (unit tests / in-process device) or by queuing a durable D1 job.
 */
export async function dispatchDeviceTool(
  context: InternalSkillContext,
  skillId: InternalSkillId,
  toolName: string,
  inputs: Record<string, unknown>,
): Promise<InternalDeviceDispatchResult> {
  if (context.device) {
    const result = await context.device.dispatch(skillId, toolName, inputs);
    if (!result || typeof result.output !== "string") {
      throw new Error("Device bridge returned an invalid result.");
    }
    return { output: result.output };
  }
  if (context.db && context.ownerId) {
    const protector = context.env?.TOKEN_ENCRYPTION_KEY
      ? createJobSecretProtector(context.env.TOKEN_ENCRYPTION_KEY) ?? undefined
      : undefined;
    const job = await enqueueInternalSkillJob(context.db, context.ownerId, skillId, toolName, inputs, {
      secretProtector: protector,
    });
    return {
      output: JSON.stringify({
        queued: true,
        jobId: job.id,
        status: job.status,
        skillId,
        tool: toolName,
        note: "Device job queued. The Badboy app will run it while signed in.",
      }),
    };
  }
  throw new Error("This internal skill needs the Badboy device bridge, but no device bridge is attached.");
}
