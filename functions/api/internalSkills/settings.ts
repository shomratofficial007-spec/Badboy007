import type { InternalSkillDatabase, InternalSkillId } from "./types.ts";

function hasOwner(ownerId: unknown): ownerId is string {
  return typeof ownerId === "string" && ownerId.trim().length > 0 && ownerId.length <= 256;
}

export interface InternalSkillSettingRow {
  skill_id: string;
  enabled: number;
}

export async function listInternalSkillEnabledMap(
  db: InternalSkillDatabase,
  ownerId: string,
): Promise<Record<string, boolean>> {
  if (!hasOwner(ownerId)) return {};
  const rows = await db.prepare(
    `SELECT skill_id, enabled FROM internal_skill_settings WHERE owner_id = ?`,
  ).bind(ownerId).all<InternalSkillSettingRow>();
  const map: Record<string, boolean> = {};
  for (const row of rows.results ?? []) {
    if (typeof row.skill_id === "string") map[row.skill_id] = row.enabled !== 0;
  }
  return map;
}

export async function isInternalSkillEnabled(
  db: InternalSkillDatabase,
  ownerId: string,
  skillId: InternalSkillId,
): Promise<boolean> {
  if (!hasOwner(ownerId)) throw new Error("Verified owner identity is required.");
  const row = await db.prepare(
    `SELECT enabled FROM internal_skill_settings WHERE owner_id = ? AND skill_id = ? LIMIT 1`,
  ).bind(ownerId, skillId).first<{ enabled: number }>();
  return row ? row.enabled !== 0 : true;
}

export async function setInternalSkillEnabled(
  db: InternalSkillDatabase,
  ownerId: string,
  skillId: InternalSkillId,
  enabled: boolean,
): Promise<{ skillId: InternalSkillId; enabled: boolean }> {
  if (!hasOwner(ownerId)) throw new Error("Verified owner identity is required.");
  const result = await db.prepare(
    `INSERT INTO internal_skill_settings (owner_id, skill_id, enabled, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(owner_id, skill_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
  ).bind(ownerId, skillId, enabled ? 1 : 0, new Date().toISOString()).run();
  if (!result.success || (result.meta?.changes ?? 0) < 1) {
    throw new Error("Internal skill toggle could not be saved.");
  }
  return { skillId, enabled };
}
