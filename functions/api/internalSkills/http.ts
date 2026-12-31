/**
 * Authenticated HTTP routes for the internal skills device bridge and status.
 */
import { claimNextInternalSkillJob, completeInternalSkillJob, getInternalSkillJob } from "./bridge.ts";
import { createJobSecretProtector } from "./jobSecrets.ts";
import { INTERNAL_HTTP_MAX_BODY_CHARS } from "./limits.ts";
import { getInternalSkill } from "./registry.ts";
import { listInternalSkillViews, getInternalSkillView } from "./service.ts";
import { setInternalSkillEnabled } from "./settings.ts";
import { maybeLazySyncInternalSkills, syncInternalSkillsToD1 } from "./sync.ts";
import type { InternalSkillDatabase, InternalSkillEnv, InternalSkillId } from "./types.ts";

export interface InternalSkillHttpEnv extends InternalSkillEnv {
  AGENT_DB?: InternalSkillDatabase;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept",
    },
  });
}

async function readJsonBody(request: Request, maxChars = INTERNAL_HTTP_MAX_BODY_CHARS): Promise<Record<string, unknown> | Response> {
  const contentType = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") return json({ code: "UNSUPPORTED_MEDIA_TYPE", error: "Content-Type must be application/json." }, 415);
  const text = await request.text();
  if (text.length > maxChars) return json({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return json({ code: "INVALID_JSON", error: "Request body must be valid JSON." }, 400);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return json({ code: "INVALID_REQUEST", error: "Request body must be a JSON object." }, 400);
  }
  return parsed as Record<string, unknown>;
}

function hasOwner(ownerId: unknown): ownerId is string {
  return typeof ownerId === "string" && ownerId.trim().length > 0 && ownerId.length <= 256;
}

/**
 * Device bridge routes:
 *   GET  /api/internal-skills/jobs/next
 *   GET  /api/internal-skills/jobs/:id
 *   POST /api/internal-skills/jobs/:id/result
 */
export async function handleInternalSkillBridgeRequest(
  request: Request,
  pathname: string,
  env: InternalSkillHttpEnv,
  ownerId: string,
): Promise<Response> {
  if (!env.AGENT_DB) return json({ code: "DB_NOT_CONFIGURED", error: "Internal skill storage is not configured." }, 503);
  if (!hasOwner(ownerId)) return json({ code: "UNAUTHORIZED", error: "Verified owner identity is required." }, 401);
  const db = env.AGENT_DB;
  const protector = env.TOKEN_ENCRYPTION_KEY
    ? createJobSecretProtector(env.TOKEN_ENCRYPTION_KEY) ?? undefined
    : undefined;

  if (pathname === "/api/internal-skills/jobs/next" && request.method === "GET") {
    const job = await claimNextInternalSkillJob(db, ownerId, { secretProtector: protector });
    return json({ job });
  }

  const resultMatch = pathname.match(/^\/api\/internal-skills\/jobs\/([^/]+)\/result$/);
  if (resultMatch && request.method === "POST") {
    const body = await readJsonBody(request);
    if (body instanceof Response) return body;
    if (typeof body.ok !== "boolean") return json({ code: "INVALID_REQUEST", error: "ok must be a boolean." }, 400);
    if (body.ok && typeof body.output !== "string") {
      return json({ code: "INVALID_REQUEST", error: "output must be a string for a successful result." }, 400);
    }
    if (!body.ok && typeof body.error !== "string" && body.error !== undefined) {
      return json({ code: "INVALID_REQUEST", error: "error must be a string." }, 400);
    }
    try {
      const result = await completeInternalSkillJob(db, ownerId, decodeURIComponent(resultMatch[1]), {
        ok: body.ok,
        ...(typeof body.output === "string" ? { output: body.output } : {}),
        ...(typeof body.error === "string" ? { error: body.error } : {}),
      }, { secretProtector: protector });
      return json(result);
    } catch (error) {
      const typed = error as Error & { code?: string; status?: string };
      if (typed.code === "NOT_FOUND") return json({ code: "NOT_FOUND", error: typed.message }, 404);
      if (typed.status) return json({ code: "JOB_ALREADY_FINISHED", error: typed.message, status: typed.status }, 409);
      return json({ code: "RESULT_FAILED", error: error instanceof Error ? error.message : "Result could not be stored." }, 400);
    }
  }

  const jobMatch = pathname.match(/^\/api\/internal-skills\/jobs\/([^/]+)$/);
  if (jobMatch && request.method === "GET") {
    const job = await getInternalSkillJob(db, ownerId, decodeURIComponent(jobMatch[1]));
    if (!job) return json({ code: "NOT_FOUND", error: "Internal skill job not found." }, 404);
    return json({ job });
  }

  return json({ code: "NOT_FOUND", error: "Endpoint not found." }, 404);
}

/** Capabilities-namespaced internal skill discovery and toggle routes. */
export async function handleInternalSkillCapabilityRoutes(
  request: Request,
  pathname: string,
  env: InternalSkillHttpEnv,
  ownerId: string,
): Promise<Response | null> {
  // Explicit Owner-auth sync: POST /api/capabilities/internal-skills/sync
  if (pathname === "/api/capabilities/internal-skills/sync" && request.method === "POST") {
    if (!hasOwner(ownerId)) return json({ code: "UNAUTHORIZED", error: "Verified owner identity is required." }, 401);
    if (!env.AGENT_DB) return json({ code: "DB_NOT_CONFIGURED", error: "Capability storage is not configured." }, 503);
    try {
      const result = await syncInternalSkillsToD1(env.AGENT_DB, ownerId);
      return json({
        ok: true,
        ownerId: result.ownerId,
        registryCount: result.registryCount,
        inserted: result.inserted,
        totalForOwner: result.totalForOwner,
      });
    } catch (error) {
      return json({
        code: "SYNC_FAILED",
        error: error instanceof Error ? error.message : "Internal skills sync failed.",
      }, 400);
    }
  }

  if (pathname === "/api/capabilities/internal-skills" && request.method === "GET") {
    if (!hasOwner(ownerId)) return json({ code: "UNAUTHORIZED", error: "Verified owner identity is required." }, 401);
    // Minimal throttled lazy sync: only when row count < registry size.
    // Never blocks or changes the list response shape.
    if (env.AGENT_DB) {
      await maybeLazySyncInternalSkills(env.AGENT_DB, ownerId);
    }
    return json({ skills: await listInternalSkillViews(env, env.AGENT_DB, ownerId) });
  }
  const toggleMatch = pathname.match(/^\/api\/capabilities\/internal-skills\/([^/]+)\/toggle$/);
  if (toggleMatch && request.method === "POST") {
    if (!hasOwner(ownerId)) return json({ code: "UNAUTHORIZED", error: "Verified owner identity is required." }, 401);
    if (!env.AGENT_DB) return json({ code: "DB_NOT_CONFIGURED", error: "Capability storage is not configured." }, 503);
    const skill = getInternalSkill(decodeURIComponent(toggleMatch[1]));
    if (!skill) return json({ code: "NOT_FOUND", error: "Internal skill not found." }, 404);
    const body = await readJsonBody(request);
    if (body instanceof Response) return body;
    if (typeof body.enabled !== "boolean") {
      return json({ code: "INVALID_REQUEST", error: "enabled must be a boolean." }, 400);
    }
    try {
      await setInternalSkillEnabled(env.AGENT_DB, ownerId, skill.id as InternalSkillId, body.enabled);
      const view = await getInternalSkillView(skill.id, env, env.AGENT_DB, ownerId);
      return json({ skill: view });
    } catch (error) {
      return json({ code: "TOGGLE_FAILED", error: error instanceof Error ? error.message : "Internal skill toggle failed." }, 400);
    }
  }
  return null;
}
