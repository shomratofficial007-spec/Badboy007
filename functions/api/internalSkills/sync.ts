/**
 * D1 metadata sync for first-party internal skills.
 *
 * Source of truth is the code registry (`INTERNAL_SKILLS`). For a given
 * authenticated owner_id we INSERT OR IGNORE one row per registry skill into
 * `ai_skills`. Existing rows are never overwritten so owner toggles / config
 * stay intact. No secrets, endpoints, tokens, or keys are written.
 */
import { INTERNAL_SKILLS } from "./registry.ts";
import type { InternalSkillDatabase, InternalSkillDefinition } from "./types.ts";

const DEFAULT_ALLOWED_SOURCES = JSON.stringify(["internal", "connected", "adapter"]);
const DEFAULT_CATEGORY = "internal";

/**
 * Throttle window for lazy sync: 5 min, in-memory per-owner, resets on cold start
 * (Worker isolate Map is not durable across deploys / new isolates).
 */
export const LAZY_SYNC_THROTTLE_MS = 5 * 60 * 1000; // 5 minutes

/** In-memory last-sync timestamps keyed by owner_id (Worker isolate scope; resets on cold start). */
const lastLazySyncByOwner = new Map<string, number>();

function hasOwner(ownerId: unknown): ownerId is string {
  return typeof ownerId === "string" && ownerId.trim().length > 0 && ownerId.length <= 256;
}

function safeMetadata(skill: InternalSkillDefinition): string {
  // Descriptions and tool names only — never env values, tokens, or URLs.
  const payload = {
    nameBn: skill.nameBn,
    description: skill.description.slice(0, 500),
    tools: skill.tools.map((t) => t.name),
    ...(skill.notes ? { notes: skill.notes.slice(0, 300) } : {}),
  };
  return JSON.stringify(payload);
}

function categoryFor(skill: InternalSkillDefinition): string {
  // Prefer a stable category derived from id; fall back to "internal".
  if (typeof skill.id === "string" && skill.id.length > 0) return skill.id;
  return DEFAULT_CATEGORY;
}

export interface SyncResult {
  ownerId: string;
  registryCount: number;
  inserted: number;
  totalForOwner: number;
}

/**
 * Persist registry metadata into ai_skills for one owner.
 * Idempotent: INSERT OR IGNORE — never overwrites existing rows.
 */
export async function syncInternalSkillsToD1(
  db: InternalSkillDatabase,
  ownerId: string,
): Promise<SyncResult> {
  if (!hasOwner(ownerId)) {
    throw new Error("Verified owner identity is required for internal skills sync.");
  }

  const now = new Date().toISOString();
  let inserted = 0;

  for (const skill of INTERNAL_SKILLS) {
    const name = typeof skill.name === "string" && skill.name.trim() ? skill.name.trim() : skill.id;
    const risk = skill.risk ?? "read_only";
    const approvalRequired = skill.requiresApproval ? 1 : 0;
    const metadataJson = safeMetadata(skill);
    const category = categoryFor(skill);

    const result = await db
      .prepare(
        `INSERT OR IGNORE INTO ai_skills (
          skill_id, owner_id, name, category, preferred_source, allowed_sources,
          risk, approval_required, configured, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'internal', ?, ?, ?, 0, ?, ?, ?)`,
      )
      .bind(
        skill.id,
        ownerId,
        name,
        category,
        DEFAULT_ALLOWED_SOURCES,
        risk,
        approvalRequired,
        metadataJson,
        now,
        now,
      )
      .run();

    if (result.success && (result.meta?.changes ?? 0) > 0) {
      inserted += 1;
    }
  }

  const countRow = await db
    .prepare(`SELECT COUNT(*) AS c FROM ai_skills WHERE owner_id = ?`)
    .bind(ownerId)
    .first<{ c: number }>();

  const totalForOwner = typeof countRow?.c === "number" ? countRow.c : INTERNAL_SKILLS.length;

  return {
    ownerId,
    registryCount: INTERNAL_SKILLS.length,
    inserted,
    totalForOwner,
  };
}

/**
 * Count existing ai_skills rows for an owner. Returns 0 on any failure
 * (e.g. table not yet migrated) so callers can treat as "needs sync".
 */
export async function countAiSkillsForOwner(
  db: InternalSkillDatabase,
  ownerId: string,
): Promise<number> {
  if (!hasOwner(ownerId)) return 0;
  try {
    const row = await db
      .prepare(`SELECT COUNT(*) AS c FROM ai_skills WHERE owner_id = ?`)
      .bind(ownerId)
      .first<{ c: number }>();
    return typeof row?.c === "number" ? row.c : 0;
  } catch {
    return 0;
  }
}

/**
 * Lazy / throttled sync: run at most once per LAZY_SYNC_THROTTLE_MS per owner,
 * and only when the row count is below the registry size.
 * Safe to call on every authenticated GET; no-ops when throttled or complete.
 */
export async function maybeLazySyncInternalSkills(
  db: InternalSkillDatabase | undefined,
  ownerId: string,
  nowMs: number = Date.now(),
): Promise<SyncResult | null> {
  if (!db || !hasOwner(ownerId)) return null;

  const last = lastLazySyncByOwner.get(ownerId) ?? 0;
  if (nowMs - last < LAZY_SYNC_THROTTLE_MS) {
    return null;
  }

  const existing = await countAiSkillsForOwner(db, ownerId);
  if (existing >= INTERNAL_SKILLS.length) {
    // Still mark throttle so we do not re-count every request.
    lastLazySyncByOwner.set(ownerId, nowMs);
    return null;
  }

  lastLazySyncByOwner.set(ownerId, nowMs);
  try {
    return await syncInternalSkillsToD1(db, ownerId);
  } catch {
    // Lazy path must never break the list response.
    return null;
  }
}

/** Test helper: clear in-memory throttle map. */
export function clearLazySyncThrottleForTests(): void {
  lastLazySyncByOwner.clear();
}
