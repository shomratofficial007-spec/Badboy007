/**
 * Jarvis Phase 2 helpers: push tokens + routines (no circular import with jarvisState).
 */
import type { D1Database } from "./agentStorage.ts";
import type { JarvisEnv } from "./jarvisState.ts";

export async function upsertPushToken(
  db: D1Database,
  ownerId: string,
  token: string,
  platform: string,
  now = new Date(),
): Promise<void> {
  const ts = now.toISOString();
  await db
    .prepare(
      `INSERT INTO jarvis_push_tokens (owner_id, token, platform, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, token) DO UPDATE SET platform = excluded.platform, updated_at = excluded.updated_at`,
    )
    .bind(ownerId, token.slice(0, 512), platform.slice(0, 32), ts, ts)
    .run();
}

export async function listPushTokens(
  db: D1Database,
  ownerId: string,
): Promise<Array<{ token: string; platform: string }>> {
  try {
    const rows = await db
      .prepare(`SELECT token, platform FROM jarvis_push_tokens WHERE owner_id = ?`)
      .bind(ownerId)
      .all<{ token: string; platform: string }>();
    return rows.results ?? [];
  } catch {
    return [];
  }
}

/** Best-effort Expo push. Only when EXPO_PUSH_ENABLED is truthy. Never throws. */
export async function tryExpoPush(
  env: JarvisEnv & { EXPO_PUSH_ENABLED?: string; EXPO_ACCESS_TOKEN?: string },
  tokens: string[],
  title: string,
  body: string,
  data: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
): Promise<number> {
  if (!tokens.length) return 0;
  const enabled = String(env.EXPO_PUSH_ENABLED ?? "").toLowerCase();
  if (enabled !== "1" && enabled !== "true" && enabled !== "yes") return 0;
  const messages = tokens.map((to) => ({
    to,
    title: title.slice(0, 100),
    body: body.slice(0, 300),
    data,
    sound: "default",
    channelId: "jarvis_alerts",
  }));
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${env.EXPO_ACCESS_TOKEN}`;
    const res = await fetcher("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers,
      body: JSON.stringify(messages),
    });
    if (!res.ok) return 0;
    const json = (await res.json()) as { data?: Array<{ status?: string }> };
    return (json.data ?? []).filter((t) => t.status === "ok").length;
  } catch {
    return 0;
  }
}

export interface JarvisRoutineView {
  routineId: string;
  name: string;
  kind: string;
  active: boolean;
  schedule: string | null;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export async function listJarvisRoutines(db: D1Database, ownerId: string): Promise<JarvisRoutineView[]> {
  try {
    const rows = await db
      .prepare(
        `SELECT routine_id, name, kind, active, schedule, config_json, created_at, updated_at
         FROM jarvis_routines WHERE owner_id = ? ORDER BY created_at ASC`,
      )
      .bind(ownerId)
      .all<{
        routine_id: string;
        name: string;
        kind: string;
        active: number;
        schedule: string | null;
        config_json: string | null;
        created_at: string;
        updated_at: string;
      }>();
    return (rows.results ?? []).map((row) => {
      let config: Record<string, unknown> = {};
      if (row.config_json) {
        try {
          const p: unknown = JSON.parse(row.config_json);
          if (p && typeof p === "object" && !Array.isArray(p)) config = p as Record<string, unknown>;
        } catch {
          /* ignore */
        }
      }
      return {
        routineId: row.routine_id,
        name: row.name,
        kind: row.kind,
        active: row.active === 1,
        schedule: row.schedule,
        config,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });
  } catch {
    return [];
  }
}

export async function upsertMorningBriefingRoutine(
  db: D1Database,
  ownerId: string,
  input: {
    enabled?: boolean;
    hour?: number;
    minute?: number;
    timezone?: string;
    deadlineHours?: number;
  },
  now = new Date(),
): Promise<JarvisRoutineView> {
  const existing = (await listJarvisRoutines(db, ownerId)).find(
    (r) => r.kind === "briefing" || r.kind === "morning_briefing",
  );
  const config = {
    hour: typeof input.hour === "number" ? input.hour : ((existing?.config.hour as number) ?? 8),
    minute: typeof input.minute === "number" ? input.minute : ((existing?.config.minute as number) ?? 0),
    timezone:
      typeof input.timezone === "string" ? input.timezone : ((existing?.config.timezone as string) ?? "Asia/Kolkata"),
    deadlineHours:
      typeof input.deadlineHours === "number"
        ? input.deadlineHours
        : ((existing?.config.deadlineHours as number) ?? 24),
  };
  const active = input.enabled === undefined ? (existing?.active ?? true) : Boolean(input.enabled);
  const ts = now.toISOString();
  const schedule = `${String(config.hour).padStart(2, "0")}:${String(config.minute).padStart(2, "0")}`;
  if (existing) {
    await db
      .prepare(
        `UPDATE jarvis_routines SET active = ?, config_json = ?, updated_at = ?, name = ?, schedule = ?
         WHERE routine_id = ? AND owner_id = ?`,
      )
      .bind(active ? 1 : 0, JSON.stringify(config), ts, "Morning briefing", schedule, existing.routineId, ownerId)
      .run();
    return (await listJarvisRoutines(db, ownerId)).find((r) => r.routineId === existing.routineId)!;
  }
  const routineId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO jarvis_routines (routine_id, owner_id, name, kind, schedule, active, created_at, updated_at, config_json)
       VALUES (?, ?, ?, 'briefing', ?, ?, ?, ?, ?)`,
    )
    .bind(routineId, ownerId, "Morning briefing", schedule, active ? 1 : 0, ts, ts, JSON.stringify(config))
    .run();
  return (await listJarvisRoutines(db, ownerId)).find((r) => r.routineId === routineId)!;
}

/** Chat context block for main + Developer mode (quiet/off → null). */
export async function buildJarvisChatContextBlock(
  db: D1Database,
  ownerId: string,
  getState: (db: D1Database, ownerId: string) => Promise<{ mode: string }>,
  buildBriefing: (db: D1Database, ownerId: string, now?: Date) => Promise<{
    summary: string;
    pendingAlerts: number | null;
    upcomingDeadlines: Array<{ title: string; at: string }>;
  }>,
  now = new Date(),
): Promise<string | null> {
  const state = await getState(db, ownerId);
  if (state.mode === "off" || state.mode === "quiet") return null;
  const briefing = await buildBriefing(db, ownerId, now);
  const lines: string[] = ["[Jarvis context]"];
  lines.push(`Mode: ${state.mode}.`);
  lines.push(briefing.summary);
  if (briefing.pendingAlerts !== null) lines.push(`Pending alerts: ${briefing.pendingAlerts}.`);
  if (briefing.upcomingDeadlines.length) {
    lines.push(
      "Upcoming deadlines: " +
        briefing.upcomingDeadlines.slice(0, 5).map((d) => `${d.title} @ ${d.at}`).join("; ") +
        ".",
    );
  } else {
    lines.push("No structured upcoming deadlines.");
  }
  return lines.join(" ");
}

/** deadline_soon from structured deadline_at only. */
export async function queueDeadlineSoonAlerts(
  db: D1Database,
  ownerId: string,
  insertAlert: (
    db: D1Database,
    ownerId: string,
    kind: string,
    payload: Record<string, unknown>,
    now: Date,
    options: { dedupeKey?: string | null },
  ) => Promise<unknown>,
  now = new Date(),
  horizonHours = 24,
): Promise<number> {
  let queued = 0;
  try {
    const until = new Date(now.getTime() + horizonHours * 60 * 60 * 1000).toISOString();
    const rows = await db
      .prepare(
        `SELECT memory_id, content, deadline_at
         FROM agent_project_memory
         WHERE owner_id = ? AND confirmed = 1 AND deleted_at IS NULL
           AND deadline_at IS NOT NULL AND deadline_at >= ? AND deadline_at <= ?
         ORDER BY deadline_at ASC LIMIT 20`,
      )
      .bind(ownerId, now.toISOString(), until)
      .all<{ memory_id: string; content: string; deadline_at: string }>();
    for (const row of rows.results ?? []) {
      if (!Number.isFinite(Date.parse(row.deadline_at))) continue;
      const deadlineAt = new Date(Date.parse(row.deadline_at)).toISOString();
      const dedupeKey = `deadline_soon:${row.memory_id}:${deadlineAt.slice(0, 13)}`;
      const result = await insertAlert(
        db,
        ownerId,
        "deadline_soon",
        {
          memoryId: row.memory_id,
          content: (row.content ?? "").slice(0, 400),
          deadline_at: deadlineAt,
          at: deadlineAt,
          title: (row.content ?? "Upcoming deadline").slice(0, 120),
        },
        now,
        { dedupeKey },
      );
      if (result) queued += 1;
    }
  } catch {
    /* deadline_at may be missing until migration 0011 */
  }
  return queued;
}
