/**
 * Jarvis all-in-one — Phase 1 server slice.
 *
 * Three owner-authenticated endpoints plus the cron entry point:
 *
 *   GET/POST /api/jarvis/state       Jarvis mode (off/ambient/listening/working/alert/quiet)
 *   GET/POST /api/jarvis/briefing    Read-only briefing + unread proactive deliveries
 *   POST    /api/jarvis/answer       Single orchestrated answer router
 *   GET     /api/jarvis/alerts/pending  Due alerts (read = delivery); scheduled stay queued
 *   POST    /api/jarvis/alerts       Owner & user deadline / sponsor follow-up alerts
 *   POST    /api/jarvis/alerts/:id/dismiss
 *   GET/POST/PATCH/DELETE /api/jarvis/commitments[/:id]
 *   GET/POST/PATCH/DELETE /api/jarvis/routines[/:id]
 *   POST    /api/jarvis/reminders    Reminder alert, optionally scheduled with `at`
 *   POST    /api/jarvis/push-token   Owner Expo push token registration
 *   scheduled()                      Cron: morning briefing + proactive alert delivery
 *
 * Design rules kept from the rest of the Worker:
 *  - identity always comes from `authenticatePersonalOwner`, never from the body;
 *  - every route is owner-scoped through `owner_id`;
 *  - read-only internal skill tools run immediately, side-effecting tools are
 *    refused with an "Owner & user" approval message (single source of truth:
 *    `internalToolRequiresApproval`);
 *  - an unconfigured skill answers with its real `unconfiguredReason`;
 *  - nothing here ever prints or stores a secret.
 */
import { createAgentStorage, type D1Database } from "./agentStorage.ts";
import {
  internalSkillTool,
  internalToolRequiresApproval,
  runInternalSkillTool,
} from "./internalSkills/service.ts";
import { getInternalSkill } from "./internalSkills/registry.ts";
import { ApprovalRequiredError } from "./internalSkills/errors.ts";
import type { InternalSkillEnv, InternalSkillDatabase, InternalSkillId } from "./internalSkills/types.ts";
import {
  buildJarvisChatContextBlock as buildPhase2ChatContextBlock,
  listJarvisRoutines as listPhase2JarvisRoutines,
  listPushTokens,
  queueDeadlineSoonAlerts,
  queueInternalSkillJobFailedAlerts,
  queueSponsorReplyAlerts,
  tryExpoPush,
  tryExpoPushWithTickets,
  upsertJarvisRoutineConfig,
  upsertPushToken,
} from "./jarvisPhase2.ts";

export const JARVIS_MODES = ["off", "ambient", "listening", "working", "alert", "quiet"] as const;
export type JarvisMode = (typeof JARVIS_MODES)[number];

/** Modes in which Jarvis is allowed to talk to the Owner & user. */
export const JARVIS_ACTIVE_MODES: readonly JarvisMode[] = ["ambient", "listening", "working", "alert"];

export interface JarvisEnv {
  AGENT_DB?: D1Database;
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
  EXPO_PUSH_ENABLED?: string;
  EXPO_ACCESS_TOKEN?: string;
}

const MAX_BODY_BYTES = 8 * 1024;
const MAX_MESSAGE_CHARS = 2_000;
const MAX_REPLY_CHARS = 4_000;
const DELIVERY_RETENTION_DAYS = 30;

export function isJarvisMode(value: unknown): value is JarvisMode {
  return typeof value === "string" && (JARVIS_MODES as readonly string[]).includes(value);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

async function readJsonObject(request: Request): Promise<Record<string, unknown> | Response> {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return jsonResponse({ code: "UNSUPPORTED_MEDIA_TYPE", error: "Content-Type must be application/json." }, 415);
  }
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return jsonResponse({ code: "INVALID_REQUEST", error: "Request body could not be read." }, 400);
  }
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return jsonResponse({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse({ code: "INVALID_REQUEST", error: "Request body must be an object." }, 400);
    }
    return parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ code: "INVALID_JSON", error: "Request body must be valid JSON." }, 400);
  }
}

/** True for SQLite/D1 "no such column" errors so Phase 2 can fall back safely. */
function isMissingColumnError(error: unknown, column: string): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return new RegExp(`(no such column|unknown column)[^\\n]*\\b${column}\\b`, "i").test(message);
}

/** True when the Worker has not had the Phase 2 push-token migration applied. */
function isMissingTableError(error: unknown, table: string): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /no such table/i.test(message) && message.toLowerCase().includes(table.toLowerCase());
}

/* ------------------------------------------------------------------ state */

export interface JarvisState {
  mode: JarvisMode;
  updatedAt: string | null;
}

export async function getJarvisState(db: D1Database, ownerId: string): Promise<JarvisState> {
  const row = await db
    .prepare("SELECT mode, updated_at FROM jarvis_state WHERE owner_id = ?")
    .bind(ownerId)
    .first<{ mode: string; updated_at: string }>();
  // A missing row means "never turned on"; a mode that is not in the CHECK
  // list can only mean schema drift, so it is reported as off, never as active.
  if (!row || !isJarvisMode(row.mode)) return { mode: "off", updatedAt: null };
  return { mode: row.mode, updatedAt: row.updated_at ?? null };
}

export async function setJarvisState(
  db: D1Database,
  ownerId: string,
  mode: JarvisMode,
  now = new Date(),
): Promise<JarvisState> {
  const updatedAt = now.toISOString();
  await db
    .prepare(
      `INSERT INTO jarvis_state (owner_id, mode, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(owner_id) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at`,
    )
    .bind(ownerId, mode, updatedAt)
    .run();
  return { mode, updatedAt };
}

/* -------------------------------------------------------------- briefing */

export interface JarvisBriefing {
  generatedAt: string;
  mode: JarvisMode;
  enabled: boolean;
  summary: string;
  memoryCount: number | null;
  activeRoutines: number | null;
  enabledInternalSkills: number | null;
  githubConnected: boolean;
  /** Undelivered + undismissed proactive alerts; null when the table is missing. */
  pendingAlerts: number | null;
  /** Structured deadlines only — see `JARVIS_DEADLINE_SOURCE`. */
  upcomingDeadlines: JarvisDeadline[];
  deadlineSource: string;
  unreadDeliveries: JarvisDelivery[];
  commitments: string[];
  nextActions: string[];
}

export type JarvisAlertKind =
  | "briefing"
  | "deadline_soon"
  | "sponsor_reply_pending"
  | "skill_job_failed"
  | "reminder";

export interface JarvisPendingAlert {
  id: string;
  kind: JarvisAlertKind | string;
  payload: Record<string, unknown>;
  createdAt: string;
  /**
   * Earliest delivery time (ISO), or null for immediate alerts. Rows created
   * before migration 0010 have no column value and always read as null =
   * deliver now, so the Phase 1 queue keeps working unchanged.
   */
  notBefore: string | null;
}

export interface JarvisDeadline {
  alertId: string;
  title: string;
  at: string;
}

/**
 * Where "upcoming deadlines" come from, stated so the briefing can never show
 * an invented date: only `jarvis_pending_alerts` rows of kind `deadline_soon`
 * whose `payload.at` (or `payload.deadline`) is a parseable ISO timestamp in
 * the future. Free-text project memory is never scanned or parsed for dates,
 * and a row without a valid structured timestamp is skipped instead of guessed.
 */
export const JARVIS_DEADLINE_SOURCE =
  "jarvis_pending_alerts.kind='deadline_soon' payload.at (structured ISO timestamp only; memory text is never parsed)";

export interface JarvisDelivery {
  id: string;
  kind: "briefing" | "alert";
  title: string;
  body: string;
  mode: string;
  createdAt: string;
}

async function countOrNull(statement: { first<T>(): Promise<T | null> }): Promise<number | null> {
  try {
    const row = await statement.first<{ total: number }>();
    return typeof row?.total === "number" ? row.total : null;
  } catch {
    // Migration not applied yet (local dev): report null, never a fake 0.
    return null;
  }
}

async function listUnreadDeliveries(db: D1Database, ownerId: string, limit = 10): Promise<JarvisDelivery[]> {
  try {
    const rows = await db
      .prepare(
        `SELECT delivery_id, kind, title, body, mode, created_at
         FROM jarvis_deliveries
         WHERE owner_id = ? AND read_at IS NULL
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .bind(ownerId, limit)
      .all<{ delivery_id: string; kind: string; title: string; body: string; mode: string; created_at: string }>();
    return (rows.results ?? []).map((row) => ({
      id: row.delivery_id,
      kind: row.kind === "alert" ? "alert" : "briefing",
      title: row.title,
      body: row.body,
      mode: row.mode,
      createdAt: row.created_at,
    }));
  } catch {
    return [];
  }
}

async function listRecentCommitments(db: D1Database, ownerId: string, limit = 5): Promise<string[]> {
  try {
    const rows = await db
      .prepare(
        `SELECT content
         FROM agent_project_memory
         WHERE owner_id = ? AND category = 'commitment' AND confirmed = 1 AND deleted_at IS NULL
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .bind(ownerId, limit)
      .all<{ content: string }>();
    return (rows.results ?? []).map((row) => row.content);
  } catch {
    return [];
  }
}

/** Parses a Worker-stored JSON payload; anything malformed reads as {}. */
function parsePayload(value: unknown): Record<string, unknown> {
  if (typeof value !== "string" || !value.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Structured deadlines from pending `deadline_soon` alerts. Only an ISO
 * timestamp stored in the payload counts; a missing or unparseable one is
 * skipped so the briefing never displays a made-up deadline.
 */
async function listUpcomingDeadlines(db: D1Database, ownerId: string, now: Date): Promise<JarvisDeadline[]> {
  try {
    const rows = await db
      .prepare(
        `SELECT alert_id, payload_json, created_at
         FROM jarvis_pending_alerts
         WHERE owner_id = ? AND kind = 'deadline_soon' AND dismissed_at IS NULL
         ORDER BY created_at DESC
         LIMIT 20`,
      )
      .bind(ownerId)
      .all<{ alert_id: string; payload_json: string; created_at: string }>();
    const nowMs = now.getTime();
    const deadlines: JarvisDeadline[] = [];
    for (const row of rows.results ?? []) {
      const payload = parsePayload(row.payload_json);
      const candidate = typeof payload.at === "string" ? payload.at : typeof payload.deadline === "string" ? payload.deadline : null;
      if (!candidate) continue;
      const parsedMs = Date.parse(candidate);
      if (!Number.isFinite(parsedMs)) continue;
      if (parsedMs < nowMs - 60 * 60 * 1000) continue; // already past: not "upcoming"
      deadlines.push({
        alertId: row.alert_id,
        title: typeof payload.title === "string" && payload.title.trim() ? payload.title.trim().slice(0, 200) : "Upcoming deadline",
        at: new Date(parsedMs).toISOString(),
      });
    }
    return deadlines.sort((left, right) => left.at.localeCompare(right.at));
  } catch {
    return [];
  }
}

export async function buildJarvisBriefing(db: D1Database, ownerId: string, now = new Date()): Promise<JarvisBriefing> {
  const state = await getJarvisState(db, ownerId);
  const [memoryCount, activeRoutines, enabledInternalSkills, commitments, unreadDeliveries, pendingAlerts, upcomingDeadlines] = await Promise.all([
    countOrNull(db.prepare("SELECT COUNT(*) AS total FROM agent_project_memory WHERE owner_id = ? AND deleted_at IS NULL").bind(ownerId)),
    countOrNull(db.prepare("SELECT COUNT(*) AS total FROM jarvis_routines WHERE owner_id = ? AND active = 1").bind(ownerId)),
    countOrNull(db.prepare("SELECT COUNT(*) AS total FROM internal_skill_settings WHERE owner_id = ? AND enabled = 1").bind(ownerId)),
    listRecentCommitments(db, ownerId),
    listUnreadDeliveries(db, ownerId),
    countOrNull(
      db
        .prepare(
          "SELECT COUNT(*) AS total FROM jarvis_pending_alerts WHERE owner_id = ? AND delivered_at IS NULL AND dismissed_at IS NULL",
        )
        .bind(ownerId),
    ),
    listUpcomingDeadlines(db, ownerId, now),
  ]);

  let githubConnected = false;
  try {
    const row = await db
      .prepare("SELECT github_login FROM github_connections WHERE owner_id = ? LIMIT 1")
      .bind(ownerId)
      .first<{ github_login: string }>();
    githubConnected = Boolean(row?.github_login);
  } catch {
    githubConnected = false;
  }

  const enabled = state.mode !== "off";
  const parts: string[] = [];
  parts.push(
    state.mode === "off"
      ? "Jarvis is off: no briefings and no proactive alerts are delivered."
      : state.mode === "quiet"
        ? "Jarvis is quiet: it stores state but stays silent until Owner & user wakes it."
        : `Jarvis is in ${state.mode} mode.`,
  );
  if (memoryCount !== null) parts.push(`${memoryCount} project memor${memoryCount === 1 ? "y" : "ies"} saved.`);
  if (activeRoutines !== null) {
    parts.push(
      activeRoutines === 0
        ? "No proactive routines are configured yet."
        : `${activeRoutines} proactive routine${activeRoutines === 1 ? "" : "s"} active.`,
    );
  }
  if (pendingAlerts !== null) {
    parts.push(
      pendingAlerts === 0
        ? "No pending proactive alerts."
        : `${pendingAlerts} pending proactive alert${pendingAlerts === 1 ? "" : "s"}.`,
    );
  }

  const nextActions: string[] = [];
  if (!enabled) {
    nextActions.push("Turn Jarvis on from the bubble to receive briefings and proactive alerts.");
  } else if (state.mode === "quiet") {
    nextActions.push("Leave quiet mode to resume scheduled briefings.");
  } else {
    if (activeRoutines === 0) nextActions.push("No proactive routines yet: briefings run on the Worker schedule.");
    nextActions.push("Ask Jarvis to search the web, list files, translate or classify text — those run immediately.");
    nextActions.push("Actions that change state ask for Owner & user approval first.");
  }
  nextActions.push(
    upcomingDeadlines.length === 0
      ? "No structured deadlines recorded — Jarvis never guesses deadlines from chat text."
      : `${upcomingDeadlines.length} upcoming deadline${upcomingDeadlines.length === 1 ? "" : "s"} from structured alert data.`,
  );

  return {
    generatedAt: now.toISOString(),
    mode: state.mode,
    enabled,
    summary: parts.join(" "),
    memoryCount,
    activeRoutines,
    enabledInternalSkills,
    githubConnected,
    pendingAlerts,
    upcomingDeadlines,
    deadlineSource: JARVIS_DEADLINE_SOURCE,
    unreadDeliveries,
    commitments,
    nextActions,
  };
}

/**
 * Phase 2 chat-context entry point. Delegates to the shared Phase 2 helper so
 * main chat and Developer mode get the same bounded context, while off/quiet
 * returns null and adds no system message.
 */
export async function buildJarvisChatContextBlock(
  db: D1Database,
  ownerId: string,
  now = new Date(),
): Promise<string | null> {
  return buildPhase2ChatContextBlock(db, ownerId, getJarvisState, buildJarvisBriefing, now);
}

export async function markJarvisDeliveriesRead(db: D1Database, ownerId: string, now = new Date()): Promise<number> {
  const result = await db
    .prepare("UPDATE jarvis_deliveries SET read_at = ? WHERE owner_id = ? AND read_at IS NULL")
    .bind(now.toISOString(), ownerId)
    .run();
  return result.meta?.changes ?? 0;
}

/* ------------------------------------------------------ pending alerts */

/**
 * Returns the owner's due undelivered, undismissed alerts and marks them
 * delivered in the same request: reading an alert *is* the delivery.
 * Scheduled alerts (`not_before` in the future, migration 0010) are neither
 * returned nor stamped; they are counted in `scheduled` instead.
 */
export async function listAndDeliverPendingAlerts(
  db: D1Database,
  ownerId: string,
  now = new Date(),
): Promise<{ alerts: JarvisPendingAlert[]; deliveredNow: number; scheduled: number }> {
  const nowIso = now.toISOString();
  const rows = await db
    .prepare(
      `SELECT alert_id, kind, payload_json, created_at, not_before
       FROM jarvis_pending_alerts
       WHERE owner_id = ? AND delivered_at IS NULL AND dismissed_at IS NULL
         AND (not_before IS NULL OR not_before <= ?)
       ORDER BY created_at DESC
       LIMIT 50`,
    )
    .bind(ownerId, nowIso)
    .all<{ alert_id: string; kind: string; payload_json: string; created_at: string; not_before: string | null }>();

  const alerts: JarvisPendingAlert[] = (rows.results ?? []).map((row) => ({
    id: row.alert_id,
    kind: row.kind,
    payload: parsePayload(row.payload_json),
    createdAt: row.created_at,
    notBefore: typeof row.not_before === "string" && row.not_before ? row.not_before : null,
  }));

  const update = await db
    .prepare(
      `UPDATE jarvis_pending_alerts SET delivered_at = ?
       WHERE owner_id = ? AND delivered_at IS NULL AND dismissed_at IS NULL
         AND (not_before IS NULL OR not_before <= ?)`,
    )
    .bind(nowIso, ownerId, nowIso)
    .run();

  // Scheduled (not yet due) alerts are counted, never delivered or stamped:
  // consuming one here would lose an alert nobody has seen yet.
  let scheduled = 0;
  try {
    const row = await db
      .prepare(
        `SELECT COUNT(*) AS total FROM jarvis_pending_alerts
         WHERE owner_id = ? AND delivered_at IS NULL AND dismissed_at IS NULL AND not_before > ?`,
      )
      .bind(ownerId, nowIso)
      .first<{ total: number }>();
    scheduled = typeof row?.total === "number" && row.total > 0 ? row.total : 0;
  } catch {
    scheduled = 0;
  }

  return { alerts, deliveredNow: update.meta?.changes ?? 0, scheduled };
}

/** Dismisses one alert. Returns false when it does not exist for this owner. */
export async function dismissPendingAlert(
  db: D1Database,
  ownerId: string,
  alertId: string,
  now = new Date(),
): Promise<boolean> {
  const result = await db
    .prepare(
      "UPDATE jarvis_pending_alerts SET dismissed_at = ? WHERE owner_id = ? AND alert_id = ? AND dismissed_at IS NULL",
    )
    .bind(now.toISOString(), ownerId, alertId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** Creates an owner-scoped pending alert (never delivered implicitly). */
export async function insertPendingAlert(
  db: D1Database,
  ownerId: string,
  kind: JarvisAlertKind | string,
  payload: Record<string, unknown>,
  now = new Date(),
  options: { notBefore?: string | null; dedupeKey?: string | null } = {},
): Promise<JarvisPendingAlert | null> {
  const alertId = crypto.randomUUID();
  const createdAt = now.toISOString();
  const notBefore =
    typeof options.notBefore === "string" && options.notBefore && Number.isFinite(Date.parse(options.notBefore))
      ? new Date(Date.parse(options.notBefore)).toISOString()
      : null;
  const dedupeKey =
    typeof options.dedupeKey === "string" && options.dedupeKey.trim()
      ? options.dedupeKey.trim().slice(0, 200)
      : null;
  const safePayload = payload ?? {};
  const payloadJson = JSON.stringify(safePayload).slice(0, 8_000);
  const alert: JarvisPendingAlert = { id: alertId, kind, payload: safePayload, createdAt, notBefore };

  try {
    const result = await db
      .prepare(
        `INSERT OR IGNORE INTO jarvis_pending_alerts
           (alert_id, owner_id, kind, payload_json, created_at, not_before, dedupe_key)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(alertId, ownerId, kind, payloadJson, createdAt, notBefore, dedupeKey)
      .run();
    return (result.meta?.changes ?? 0) > 0 ? alert : null;
  } catch (error) {
    if (!isMissingColumnError(error, "dedupe_key")) throw error;
    // Migration 0011 not applied yet: preserve the Phase 1 insert so alerts
    // are never lost, while honestly giving up dedupe until the column exists.
  }

  const fallback = await db
    .prepare(
      `INSERT INTO jarvis_pending_alerts (alert_id, owner_id, kind, payload_json, created_at, not_before)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(alertId, ownerId, kind, payloadJson, createdAt, notBefore)
    .run();
  return (fallback.meta?.changes ?? 0) > 0 ? alert : null;
}

/* --------------------------------------------------------- commitments */

/**
 * Writes a confirmed commitment (`confirmed = 1`) into `agent_project_memory`
 * under the Jarvis project. Used by both the `remember …` router path and
 * POST /api/jarvis/commitments, so there is exactly one insert path.
 */
export async function insertJarvisCommitment(
  db: D1Database,
  ownerId: string,
  content: string,
  now = new Date(),
  deadlineAt: string | null = null,
): Promise<string | null> {
  const storage = createAgentStorage(db);
  const projectId = await storage.upsertProject({
    projectId: crypto.randomUUID(),
    ownerId,
    projectKey: "jarvis",
    name: "Jarvis",
    summary: "Confirmed commitments recorded by the Jarvis assistant.",
  });
  const memoryId = crypto.randomUUID();
  const timestamp = now.toISOString();

  if (deadlineAt) {
    try {
      const dated = await db
        .prepare(
          `INSERT INTO agent_project_memory
             (memory_id, owner_id, project_id, category, content, source, privacy_level, confirmed, created_at, updated_at, deadline_at)
           VALUES (?, ?, ?, 'commitment', ?, 'jarvis', 'private', 1, ?, ?, ?)`,
        )
        .bind(memoryId, ownerId, projectId, content, timestamp, timestamp, deadlineAt)
        .run();
      return (dated.meta?.changes ?? 0) === 1 ? memoryId : null;
    } catch (error) {
      if (!isMissingColumnError(error, "deadline_at")) throw error;
      // Migration 0011 not applied yet: never lose the commitment itself.
    }
  }

  const result = await db
    .prepare(
      `INSERT INTO agent_project_memory
         (memory_id, owner_id, project_id, category, content, source, privacy_level, confirmed, created_at, updated_at)
       VALUES (?, ?, ?, 'commitment', ?, 'jarvis', 'private', 1, ?, ?)`,
    )
    .bind(memoryId, ownerId, projectId, content, timestamp, timestamp)
    .run();
  return (result.meta?.changes ?? 0) === 1 ? memoryId : null;
}

/** Parses the optional ISO commitment deadline; invalid values are refused with 400. */
function parseOptionalIsoDeadline(value: unknown): { ok: true; iso: string | null } | { ok: false } {
  if (value === undefined) return { ok: true, iso: null };
  if (typeof value !== "string") return { ok: false };
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return { ok: false };
  return { ok: true, iso: new Date(parsed).toISOString() };
}

export interface JarvisCommitment {
  id: string;
  content: string;
  source: string;
  createdAt: string;
  updatedAt: string;
  deadlineAt?: string | null;
}

/** Escapes a user query for a `LIKE ... ESCAPE '\'` pattern. */
function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export interface JarvisCommitmentListOptions {
  /** Case-insensitive substring search over commitment content. */
  query?: string;
  limit?: number;
  offset?: number;
}

/**
 * Confirmed, non-deleted commitments for this owner (recall list).
 * `query` filters by content substring; `limit`/`offset` page the result.
 * The query is bound as a parameter (never interpolated), so a search term
 * can only ever match rows, never change the statement.
 */
export async function listJarvisCommitments(
  db: D1Database,
  ownerId: string,
  options: JarvisCommitmentListOptions = {},
): Promise<JarvisCommitment[]> {
  const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 50) || 50));
  const offset = Math.min(100_000, Math.max(0, Math.floor(options.offset ?? 0) || 0));
  const query = typeof options.query === "string" ? collapse(options.query).slice(0, 200) : "";
  const rows = query
    ? await db
        .prepare(
          `SELECT memory_id, content, source, created_at, updated_at
           FROM agent_project_memory
           WHERE owner_id = ? AND category = 'commitment' AND confirmed = 1 AND deleted_at IS NULL
             AND content LIKE ? ESCAPE '\\'
           ORDER BY updated_at DESC
           LIMIT ? OFFSET ?`,
        )
        .bind(ownerId, `%${escapeLikePattern(query)}%`, limit, offset)
        .all<{ memory_id: string; content: string; source: string; created_at: string; updated_at: string }>()
    : await db
        .prepare(
          `SELECT memory_id, content, source, created_at, updated_at
           FROM agent_project_memory
           WHERE owner_id = ? AND category = 'commitment' AND confirmed = 1 AND deleted_at IS NULL
           ORDER BY updated_at DESC
           LIMIT ? OFFSET ?`,
        )
        .bind(ownerId, limit, offset)
        .all<{ memory_id: string; content: string; source: string; created_at: string; updated_at: string }>();
  return (rows.results ?? []).map((row) => ({
    id: row.memory_id,
    content: row.content,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

async function getCommitment(db: D1Database, ownerId: string, memoryId: string): Promise<JarvisCommitment | null> {
  const rows = await db
    .prepare(
      `SELECT memory_id, content, source, created_at, updated_at
       FROM agent_project_memory
       WHERE owner_id = ? AND memory_id = ? AND category = 'commitment' AND confirmed = 1 AND deleted_at IS NULL`,
    )
    .bind(ownerId, memoryId)
    .all<{ memory_id: string; content: string; source: string; created_at: string; updated_at: string }>();
  const row = (rows.results ?? [])[0];
  if (!row) return null;
  return { id: row.memory_id, content: row.content, source: row.source, createdAt: row.created_at, updatedAt: row.updated_at };
}

/**
 * Soft-deletes (or supersedes) a confirmed commitment. Nothing is ever
 * hard-deleted: `deleted_at` keeps the audit trail intact.
 */
export async function softDeleteJarvisCommitment(
  db: D1Database,
  ownerId: string,
  memoryId: string,
  now = new Date(),
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE agent_project_memory
       SET deleted_at = ?, updated_at = ?
       WHERE owner_id = ? AND memory_id = ? AND category = 'commitment' AND confirmed = 1 AND deleted_at IS NULL`,
    )
    .bind(now.toISOString(), now.toISOString(), ownerId, memoryId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/**
 * Correction: the old row is soft-deleted (superseded) and a new confirmed row
 * carries the corrected content, so both the original and the correction stay
 * auditable while only the corrected one is listed.
 */
async function getCommitmentDeadlineAt(db: D1Database, ownerId: string, memoryId: string): Promise<string | null> {
  try {
    const row = await db
      .prepare("SELECT deadline_at FROM agent_project_memory WHERE owner_id = ? AND memory_id = ?")
      .bind(ownerId, memoryId)
      .first<{ deadline_at: string | null }>();
    return typeof row?.deadline_at === "string" && row.deadline_at ? row.deadline_at : null;
  } catch {
    return null; // deadline_at may not exist until migration 0011
  }
}

export async function supersedeJarvisCommitment(
  db: D1Database,
  ownerId: string,
  memoryId: string,
  content: string,
  now = new Date(),
  deadlineAt?: string | null,
): Promise<JarvisCommitment | null> {
  const existing = await getCommitment(db, ownerId, memoryId);
  if (!existing) return null;
  const carried = deadlineAt === undefined ? await getCommitmentDeadlineAt(db, ownerId, memoryId) : deadlineAt;
  const superseded = await softDeleteJarvisCommitment(db, ownerId, memoryId, now);
  if (!superseded) return null;
  const newId = await insertJarvisCommitment(db, ownerId, content, now, carried);
  if (!newId) return null;
  const created = await getCommitment(db, ownerId, newId);
  return created ? { ...created, ...(carried ? { deadlineAt: carried } : {}) } : null;
}

/* ------------------------------------------------------------ routines */

/**
 * Proactive routines (`jarvis_routines`, migration 0009). Phase 1 only
 * counted active routines in the briefing; the Owner & user now manages them
 * here (GET/POST/PATCH/DELETE /api/jarvis/routines). A routine is owner
 * configuration, not an audit record, so DELETE removes the row (unlike
 * commitments, which soft-delete). `schedule` is free text the Owner & user
 * wrote (e.g. "daily 09:00") — Jarvis never invents one.
 */
export const JARVIS_ROUTINE_KINDS = ["briefing", "alert"] as const;
export type JarvisRoutineKind = (typeof JARVIS_ROUTINE_KINDS)[number];
export const JARVIS_ROUTINE_CONFIG_KINDS = ["morning_briefing", "deadline_threshold"] as const;
export type JarvisRoutineConfigKind = (typeof JARVIS_ROUTINE_CONFIG_KINDS)[number];

function isJarvisRoutineConfigKind(value: unknown): value is JarvisRoutineConfigKind {
  return typeof value === "string" && (JARVIS_ROUTINE_CONFIG_KINDS as readonly string[]).includes(value);
}

function isValidIanaTimezone(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

/** Validates config_json for config-driven routines; never accepts arbitrary keys. */
function validateRoutineConfig(
  kind: JarvisRoutineConfigKind,
  raw: unknown,
): { ok: true; config: Record<string, unknown>; active: boolean; name: string; schedule: string | null } | { ok: false } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false };
  const input = raw as Record<string, unknown>;
  if (kind === "morning_briefing") {
    const hour = input.hour ?? 8;
    const minute = input.minute ?? 0;
    const timezone = input.timezone ?? "Asia/Kolkata";
    const enabled = input.enabled === undefined ? true : input.enabled;
    if (
      typeof hour !== "number" || !Number.isInteger(hour) || hour < 0 || hour > 23 ||
      typeof minute !== "number" || !Number.isInteger(minute) || minute < 0 || minute > 59 ||
      !isValidIanaTimezone(timezone) ||
      typeof enabled !== "boolean"
    ) {
      return { ok: false };
    }
    return {
      ok: true,
      config: { hour, minute, timezone, deadlineHours: 24 },
      active: enabled,
      name: "Morning briefing",
      schedule: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    };
  }
  const hours = input.hours ?? 24;
  if (typeof hours !== "number" || !Number.isInteger(hours) || hours < 1 || hours > 168) return { ok: false };
  return {
    ok: true,
    config: { hours },
    active: true,
    name: "Deadline threshold",
    schedule: null,
  };
}

export function isJarvisRoutineKind(value: unknown): value is JarvisRoutineKind {
  return typeof value === "string" && (JARVIS_ROUTINE_KINDS as readonly string[]).includes(value);
}

export interface JarvisRoutine {
  id: string;
  name: string;
  kind: JarvisRoutineKind;
  schedule: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

const MAX_ROUTINE_NAME_CHARS = 200;
const MAX_ROUTINE_SCHEDULE_CHARS = 200;

function routineRow(row: {
  routine_id: string;
  name: string;
  kind: string;
  schedule: string | null;
  active: number;
  created_at: string;
  updated_at: string;
}): JarvisRoutine {
  return {
    id: row.routine_id,
    name: row.name,
    kind: isJarvisRoutineKind(row.kind) ? row.kind : "briefing",
    schedule: typeof row.schedule === "string" && row.schedule.trim() ? row.schedule : null,
    active: row.active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** All routines for this owner, active first, newest first within each group. */
export async function listJarvisRoutines(db: D1Database, ownerId: string): Promise<JarvisRoutine[]> {
  const rows = await db
    .prepare(
      `SELECT routine_id, name, kind, schedule, active, created_at, updated_at
       FROM jarvis_routines
       WHERE owner_id = ?
       ORDER BY active DESC, created_at DESC
       LIMIT 100`,
    )
    .bind(ownerId)
    .all<{ routine_id: string; name: string; kind: string; schedule: string | null; active: number; created_at: string; updated_at: string }>();
  return (rows.results ?? []).map(routineRow);
}

async function getJarvisRoutine(db: D1Database, ownerId: string, routineId: string): Promise<JarvisRoutine | null> {
  const rows = await db
    .prepare(
      `SELECT routine_id, name, kind, schedule, active, created_at, updated_at
       FROM jarvis_routines
       WHERE owner_id = ? AND routine_id = ?`,
    )
    .bind(ownerId, routineId)
    .all<{ routine_id: string; name: string; kind: string; schedule: string | null; active: number; created_at: string; updated_at: string }>();
  const row = (rows.results ?? [])[0];
  return row ? routineRow(row) : null;
}

export async function insertJarvisRoutine(
  db: D1Database,
  ownerId: string,
  input: { name: string; kind: JarvisRoutineKind; schedule: string | null },
  now = new Date(),
): Promise<JarvisRoutine | null> {
  const routineId = crypto.randomUUID();
  const timestamp = now.toISOString();
  const result = await db
    .prepare(
      `INSERT INTO jarvis_routines (routine_id, owner_id, name, kind, schedule, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .bind(routineId, ownerId, input.name, input.kind, input.schedule, timestamp, timestamp)
    .run();
  if ((result.meta?.changes ?? 0) !== 1) return null;
  return getJarvisRoutine(db, ownerId, routineId);
}

/**
 * Applies a partial patch to a routine. Returns null when the routine does
 * not exist for this owner. The UPDATE always writes the fully merged row,
 * so the statement shape never depends on which fields were present.
 */
export async function updateJarvisRoutine(
  db: D1Database,
  ownerId: string,
  routineId: string,
  patch: { name?: string; kind?: JarvisRoutineKind; schedule?: string | null; active?: boolean },
  now = new Date(),
): Promise<JarvisRoutine | null> {
  const existing = await getJarvisRoutine(db, ownerId, routineId);
  if (!existing) return null;
  const merged = {
    name: patch.name ?? existing.name,
    kind: patch.kind ?? existing.kind,
    schedule: patch.schedule !== undefined ? patch.schedule : existing.schedule,
    active: patch.active !== undefined ? patch.active : existing.active,
  };
  const result = await db
    .prepare(
      `UPDATE jarvis_routines
       SET name = ?, kind = ?, schedule = ?, active = ?, updated_at = ?
       WHERE owner_id = ? AND routine_id = ?`,
    )
    .bind(merged.name, merged.kind, merged.schedule, merged.active ? 1 : 0, now.toISOString(), ownerId, routineId)
    .run();
  if ((result.meta?.changes ?? 0) === 0) return null;
  return getJarvisRoutine(db, ownerId, routineId);
}

/** Hard-deletes one routine configuration row for this owner. */
export async function deleteJarvisRoutine(db: D1Database, ownerId: string, routineId: string): Promise<boolean> {
  const result = await db
    .prepare("DELETE FROM jarvis_routines WHERE owner_id = ? AND routine_id = ?")
    .bind(ownerId, routineId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/* ---------------------------------------------------------------- answer */

export type JarvisRoute =
  | { kind: "none" }
  | { kind: "input_required"; reply: string }
  | {
      kind: "skill";
      skillId: InternalSkillId;
      toolName: string;
      inputs: Record<string, unknown>;
    };

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function withoutLeading(message: string, pattern: RegExp): string {
  return collapse(message.replace(pattern, " "));
}

/** "translate hello to bangla" -> { text: "hello", target_language: "bn" } */
function buildTranslateInputs(message: string): Record<string, unknown> | null {
  let text = message;
  let target: string | null = null;

  const banglaTarget = text.match(/বাংলায়|বাংলা\s*ভাষায়/);
  if (banglaTarget) {
    target = "bn";
    text = text.replace(banglaTarget[0], " ");
  }

  const englishTarget = text.match(/\bto\s+(english|ইংরেজি)\b/i);
  if (englishTarget) {
    target = "en";
    text = text.replace(englishTarget[0], " ");
  }

  const namedTarget = text.match(/\bto\s+([a-zA-Z][a-zA-Z-]{1,20})\b/i);
  if (namedTarget && !target) {
    const name = namedTarget[1].toLowerCase();
    const known: Record<string, string> = {
      bangla: "bn", bengali: "bn", hindi: "hi", urdu: "ur", arabic: "ar",
      french: "fr", spanish: "es", german: "de", japanese: "ja",
      chinese: "zh", korean: "ko", russian: "ru", portuguese: "pt",
      italian: "it", turkish: "tr", indonesian: "id",
    };
    if (known[name]) {
      target = known[name];
      text = text.replace(namedTarget[0], " ");
    } else if (/^[a-z]{2,3}$/.test(name)) {
      target = name;
      text = text.replace(namedTarget[0], " ");
    } else {
      return null; // unknown language name: answer honestly instead of guessing.
    }
  }

  text = withoutLeading(text, /translate|অনুবাদ(?:\s*কর(?:ো|া|েন)?|ে)?/gi)
    .replace(/^(please|দয়া করে|ধরে)\s+/i, "")
    .replace(/\s+(into|to|এ)\s+$/i, "")
    .trim();

  if (!text) return null;
  if (!target) target = /[\u0980-\u09FF]/.test(text) ? "en" : "bn";
  return { text: text.slice(0, 8_000), target_language: target };
}

function buildSearchQuery(message: string): string {
  const command = /^(search|web search|look up|find out|research|google|সার্চ করো|রিসার্চ করো|খোঁজো|খোজো|খুঁজে দাও)\s*/i;
  const filler = /^(for|about|on|the|web|online|ওয়েবে|ইন্টারনেটে|সম্পর্কে)\b\s*/i;
  let text = message.replace(/^(please\s+)?(can you\s+)?(could you\s+)?/i, "").replace(command, "");
  for (let pass = 0; pass < 3 && filler.test(text); pass += 1) {
    text = text.replace(filler, "");
  }
  return collapse(text).replace(/[?!.]+$/, "");
}

/**
 * Deterministic intent router. It only ever maps a message onto one of the 12
 * first-party internal skills (or nothing): no free-form execution, no
 * state-changing shortcut, and the approval decision itself is left to
 * `internalToolRequiresApproval` so the existing rule stays the single source
 * of truth.
 */
export function selectJarvisRoute(rawMessage: string): JarvisRoute {
  const message = collapse(rawMessage);
  if (!message) return { kind: "none" };

  // --- read-only routes -------------------------------------------------
  if (/(translate|অনুবাদ)/i.test(message)) {
    const inputs = buildTranslateInputs(message);
    if (inputs) return { kind: "skill", skillId: "language_translation", toolName: "translate_text", inputs };
    return {
      kind: "input_required",
      reply: "What should Jarvis translate, and to which language? Example: translate 'good morning' to bangla.",
    };
  }

  if (/\b(classify|categorize|label this|শ্রেণীবিভাগ)\b/i.test(message)) {
    const text = withoutLeading(message, /^(please\s+)?(classify|categorize|label this|শ্রেণীবিভাগ কর(?:ো|া|েন)?)\s*/i);
    if (!text) {
      return { kind: "input_required", reply: "Send the text you want Jarvis to classify." };
    }
    return { kind: "skill", skillId: "content_classification", toolName: "classify", inputs: { text: text.slice(0, 12_000) } };
  }

  if (/^(list|show|print)\s+(the\s+)?(file|files|ফাইল)/i.test(message) || /ফাইল\s*(গুলো|তালিকা|লিস্ট)/i.test(message)) {
    return { kind: "skill", skillId: "file_management", toolName: "list_files", inputs: {} };
  }

  if (/\b(search|web search|look up|find out|research|news|weather|latest|রিসার্চ|খবর|সংবাদ|আবহাওয়া|ওয়েব|ট্রেন্ড)\b/i.test(message) || /খবর|আবহাওয়া|সংবাদ/.test(message)) {
    const query = buildSearchQuery(message).slice(0, 400);
    if (!query) {
      return { kind: "input_required", reply: "What should Jarvis search for?" };
    }
    return { kind: "skill", skillId: "web_information", toolName: "websearch", inputs: { query } };
  }

  // --- state-changing routes (refused unless Owner & user approves) ------
  if (/\b(pet|pets|পেট|পিক্সেল পেট)\b/i.test(message)) {
    return { kind: "skill", skillId: "pet_pack", toolName: "pet_generate", inputs: {} };
  }
  if (/\b(image|images|photo|picture|video|ছবি|ভিডিও|রেন্ডার)\b/i.test(message) && /\b(generate|make|create|draw|render|বানাও|বানাও|তৈরি|করো|করে)\b|ছবি|ভিডিও/.test(message)) {
    const wantsVideo = /\bvideo|ভিডিও\b/i.test(message);
    return {
      kind: "skill",
      skillId: "image_video_generation",
      toolName: wantsVideo ? "generate_video" : "generate_image",
      inputs: {},
    };
  }
  if (/\b(write|save|edit|overwrite|লেখা|সেভ|সম্পাদনা)\b/i.test(message) && /\bfile|files|ফাইল|ডকুমেন্ট\b/i.test(message)) {
    return { kind: "skill", skillId: "file_management", toolName: "write", inputs: {} };
  }
  if (/\b(browse|browser|ব্রাউজার)\b/i.test(message)) {
    return { kind: "skill", skillId: "browser_control", toolName: "browser_open", inputs: {} };
  }
  if (/\b(mini app|mini-app|মিনি অ্যাপ)\b/i.test(message)) {
    return { kind: "skill", skillId: "mini_app_development", toolName: "mini_app_create", inputs: {} };
  }
  if (/\b(subagent|sub-agent|সাবএজেন্ট|সাব এজেন্ট)\b/i.test(message)) {
    return { kind: "skill", skillId: "subagent", toolName: "subagent_run", inputs: {} };
  }
  if (/\b(worktree|ওয়ার্কট্রি|ওয়ার্কট্রি)\b/i.test(message)) {
    return { kind: "skill", skillId: "session_worktree", toolName: "session_create", inputs: {} };
  }
  if (/\b(reverse engineer|apk (analyze|analysis|বিশ্লেষণ)|রিভার্স ইঞ্জিনিয়ারিং)\b/i.test(message)) {
    return { kind: "skill", skillId: "reverse_engineering", toolName: "analyze_metadata", inputs: {} };
  }
  if (/\b(ui design|redesign|ডিজাইন কর|ইউআই ডিজাইন)\b/i.test(message)) {
    return { kind: "skill", skillId: "ui_design", toolName: "stitch_design", inputs: {} };
  }

  return { kind: "none" };
}

export type JarvisAnswerStatus =
  | "no_route"
  | "input_required"
  | "needs_approval"
  | "unconfigured"
  | "completed"
  | "remembered"
  | "error";

export interface JarvisAnswer {
  status: JarvisAnswerStatus;
  reply: string;
  skillId?: InternalSkillId;
  skillName?: string;
  toolName?: string;
  source?: string;
  trusted?: boolean;
}

function truncateReply(value: string): string {
  if (value.length <= MAX_REPLY_CHARS) return value;
  return `${value.slice(0, MAX_REPLY_CHARS)}\n… (truncated)`;
}

function honestErrorReply(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return truncateReply(error.message.trim());
  return "Jarvis could not complete that request on this Worker.";
}

function approvalReply(skillName: string, toolLabel: string, sideEffecting: boolean): string {
  return sideEffecting
    ? `Owner & user approval required: ${skillName} — ${toolLabel} changes state, so Jarvis does not run it on its own. Continue from Capabilities with Owner & user approval.`
    : `Owner & user approval required: ${skillName} — ${toolLabel} sits behind this skill's approval rule, so Jarvis does not run it on its own. Continue from Capabilities with Owner & user approval.`;
}

/**
 * "remember ..." / "মনে রাখো ..." is the Owner & user explicitly confirming a
 * commitment, so it is stored in `agent_project_memory` right away (category
 * `commitment`, source `jarvis`) and returned by the briefing.
 */
async function tryRecordCommitment(
  db: D1Database | undefined,
  ownerId: string,
  message: string,
): Promise<JarvisAnswer | null> {
  const match = message.match(/^(?:remember|note|মনে\s*রাখ|মনে\s*রাখো|মনেরাখ)\s*(?:that|this|:|-)?\s*(.+)$/i);
  if (!match) return null;
  const commitment = collapse(match[1]).slice(0, 4_000);
  if (!commitment) {
    return { status: "input_required", reply: "What should Jarvis remember? Example: remember the app ships on Friday." };
  }
  if (!db) {
    return { status: "error", reply: "Project memory storage is not configured, so nothing was saved." };
  }
  try {
    const memoryId = await insertJarvisCommitment(db, ownerId, commitment);
    if (!memoryId) {
      return { status: "error", reply: "That commitment could not be saved to project memory." };
    }
    return {
      status: "remembered",
      reply: `Noted. Jarvis saved that as a confirmed commitment: “${truncateReply(commitment)}”`,
    };
  } catch (error) {
    return { status: "error", reply: honestErrorReply(error) };
  }
}

export async function runJarvisAnswer(
  rawMessage: string,
  env: JarvisEnv,
  ownerId: string,
  fetcher: typeof fetch = fetch,
): Promise<JarvisAnswer> {
  const message = collapse(rawMessage);
  if (!message) return { status: "input_required", reply: "Ask Jarvis something first." };
  if (message.length > MAX_MESSAGE_CHARS) {
    return { status: "error", reply: `That message is too long for the Jarvis router (max ${MAX_MESSAGE_CHARS} characters).` };
  }

  const remembered = await tryRecordCommitment(env.AGENT_DB, ownerId, message);
  if (remembered) return remembered;

  const route = selectJarvisRoute(message);
  if (route.kind === "none") {
    return { status: "no_route", reply: "" };
  }
  if (route.kind === "input_required") {
    return { status: "input_required", reply: route.reply };
  }

  const skill = getInternalSkill(route.skillId);
  if (!skill) {
    return { status: "error", reply: "This capability does not exist on this Worker." };
  }
  const tool = internalSkillTool(skill, route.toolName);
  if (!tool) {
    return { status: "error", reply: `This Worker has no ${route.toolName} tool for ${skill.name}.` };
  }

  const skillName = skill.name;
  const toolLabel = tool.label;

  if (!skill.configured(env as InternalSkillEnv)) {
    return {
      status: "unconfigured",
      skillId: skill.id,
      skillName,
      toolName: tool.name,
      reply: skill.unconfiguredReason ?? `${skill.name} is not configured on this Worker.`,
    };
  }

  if (internalToolRequiresApproval(skill, tool)) {
    return {
      status: "needs_approval",
      skillId: skill.id,
      skillName,
      toolName: tool.name,
      reply: approvalReply(skillName, toolLabel, tool.sideEffecting),
    };
  }

  try {
    const result = await runInternalSkillTool(skill.id, tool.name, route.inputs, {
      env: env as InternalSkillEnv,
      db: env.AGENT_DB as unknown as InternalSkillDatabase | undefined,
      ownerId,
      approved: false,
      fetcher,
    });
    return {
      status: "completed",
      reply: truncateReply(result.output),
      skillId: skill.id,
      skillName,
      toolName: tool.name,
      ...(result.source ? { source: result.source } : {}),
      trusted: Boolean(result.trusted),
    };
  } catch (error) {
    // Defence in depth: the tool itself may still demand approval.
    if (error instanceof ApprovalRequiredError) {
      return {
        status: "needs_approval",
        skillId: skill.id,
        skillName,
        toolName: tool.name,
        reply: approvalReply(skillName, toolLabel, tool.sideEffecting),
      };
    }
    return {
      status: "error",
      skillId: skill.id,
      skillName,
      toolName: tool.name,
      reply: honestErrorReply(error),
    };
  }
}

/* ----------------------------------------------------------- scheduled */

export interface JarvisScheduledResult {
  ownersScanned: number;
  briefingsDelivered: number;
  alertsDelivered: number;
  expiredDeliveriesRemoved: number;
  expiredAlertsRemoved: number;
}

async function insertDelivery(
  db: D1Database,
  input: {
    ownerId: string;
    kind: "briefing" | "alert";
    title: string;
    body: string;
    mode: string;
    sourceRef: string;
    now: Date;
  },
): Promise<boolean> {
  try {
    const result = await db
      .prepare(
        `INSERT INTO jarvis_deliveries
           (delivery_id, owner_id, kind, title, body, mode, source_ref, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (owner_id, source_ref) DO NOTHING`,
      )
      .bind(
        crypto.randomUUID(),
        input.ownerId,
        input.kind,
        input.title.slice(0, 200),
        input.body.slice(0, 2_000),
        input.mode,
        input.sourceRef,
        input.now.toISOString(),
      )
      .run();
    return (result.meta?.changes ?? 0) > 0;
  } catch {
    return false;
  }
}

async function collectFailedTerminalAlerts(
  db: D1Database,
  ownerId: string,
  since: string,
  limit = 5,
): Promise<Array<{ jobId: string; title: string; body: string }>> {
  try {
    const rows = await db
      .prepare(
        `SELECT job_id, command, exit_code, updated_at
         FROM terminal_jobs
         WHERE owner_id = ? AND status = 'failed' AND updated_at >= ?
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .bind(ownerId, since, limit)
      .all<{ job_id: string; command: string; exit_code: number | null; updated_at: string }>();
    return (rows.results ?? []).map((row) => ({
      jobId: row.job_id,
      title: "Terminal command failed",
      body: `“${row.command.slice(0, 160)}” exited with code ${row.exit_code ?? "unknown"} at ${row.updated_at}.`,
    }));
  } catch {
    return [];
  }
}

/**
 * Queues a `skill_job_failed` proactive alert for a failed terminal job.
 *
 * The alert id is derived from the terminal job id and the insert uses
 * `INSERT OR IGNORE`, so the queue is idempotent: however often the cron runs,
 * one failure produces exactly one alert. GET /api/jarvis/alerts/pending
 * delivers it and the Owner & user dismisses it from the Jarvis screen; the
 * alert id stays within the `[A-Za-z0-9_-]` route-id charset so the dismiss
 * endpoint can address it.
 */
async function insertFailedJobAlert(
  db: D1Database,
  ownerId: string,
  alert: { jobId: string; title: string; body: string },
  now: Date,
): Promise<boolean> {
  const safeJobId = alert.jobId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  if (!safeJobId) return false;
  try {
    const inserted = await db
      .prepare(
        `INSERT OR IGNORE INTO jarvis_pending_alerts (alert_id, owner_id, kind, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(
        `terminal_job-${safeJobId}`,
        ownerId,
        "skill_job_failed",
        JSON.stringify({ jobId: alert.jobId, title: alert.title, body: alert.body }).slice(0, 8_000),
        now.toISOString(),
      )
      .run();
    return (inserted.meta?.changes ?? 0) > 0;
  } catch {
    return false;
  }
}

interface MorningBriefingConfig {
  hour: number;
  minute: number;
  timezone: string;
  deadlineHours: number;
}

function boundedInt(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

/** Active briefing routine config_json, with the documented 08:00 Asia/Kolkata default. */
async function resolveMorningBriefingConfig(db: D1Database, ownerId: string): Promise<MorningBriefingConfig> {
  const fallback: MorningBriefingConfig = { hour: 8, minute: 0, timezone: "Asia/Kolkata", deadlineHours: 24 };
  const routines = await listPhase2JarvisRoutines(db, ownerId);
  const routine = routines.find((entry) => entry.active && (entry.kind === "briefing" || entry.kind === "morning_briefing"));
  const threshold = routines.find((entry) => entry.active && entry.kind === "deadline_threshold");
  const timezone = typeof routine?.config.timezone === "string" && routine.config.timezone.trim()
    ? routine.config.timezone.trim()
    : fallback.timezone;
  return {
    hour: boundedInt(routine?.config.hour, 0, 23, fallback.hour),
    minute: boundedInt(routine?.config.minute, 0, 59, fallback.minute),
    timezone,
    deadlineHours: boundedInt(
      threshold?.config.hours ?? routine?.config.deadlineHours,
      1,
      168,
      fallback.deadlineHours,
    ),
  };
}

/** Local wall-clock date and minutes from an IANA timezone, without guessing. */
function localClockParts(now: Date, timezone: string): { dateKey: string; minutesOfDay: number } | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const part = (type: string) => parts.find((entry) => entry.type === type)?.value;
    const year = part("year");
    const month = part("month");
    const day = part("day");
    const hour = part("hour");
    const minute = part("minute");
    if (!year || !month || !day || !hour || !minute) return null;
    const h = Number(hour) % 24;
    const m = Number(minute);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    return { dateKey: `${year}-${month}-${day}`, minutesOfDay: h * 60 + m };
  } catch {
    return null;
  }
}

/** Half-open 30-minute window [hour:minute, hour:minute+30), including midnight wrap. */
function isInsideBriefingWindow(clock: { minutesOfDay: number }, hour: number, minute: number): boolean {
  const start = hour * 60 + minute;
  const end = start + 30;
  if (end <= 24 * 60) return clock.minutesOfDay >= start && clock.minutesOfDay < end;
  return clock.minutesOfDay >= start || clock.minutesOfDay < end - 24 * 60;
}

/** Best-effort Expo delivery for a real queued alert. No-op unless EXPO_PUSH_ENABLED is set. */
async function sendJarvisPushIfEnabled(
  env: JarvisEnv,
  ownerId: string,
  title: string,
  body: string,
  data: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const db = env.AGENT_DB;
  if (!db) return;
  try {
    const tokens = (await listPushTokens(db, ownerId)).map((row) => row.token);
    if (tokens.length === 0) return;
    await tryExpoPush(
      env as JarvisEnv & { EXPO_PUSH_ENABLED?: string; EXPO_ACCESS_TOKEN?: string },
      tokens,
      title,
      body,
      data,
      fetcher,
    );
  } catch {
    // Push is best-effort: the pending alert remains for the app's local fallback.
  }
}

/**
 * Immediate push attempt for a newly queued alert. Records only ticket metadata
 * in payload_json.push (never device tokens) and never sets delivered_at.
 */
async function attemptExpoPushForAlert(
  env: JarvisEnv,
  ownerId: string,
  alert: JarvisPendingAlert,
  title: string,
  body: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const db = env.AGENT_DB;
  if (!db) return;
  try {
    const state = await getJarvisState(db, ownerId);
    if (state.mode === "off" || state.mode === "quiet") return;
    const tokens = (await listPushTokens(db, ownerId)).map((row) => row.token);
    if (tokens.length === 0) return;
    const attemptedAt = new Date().toISOString();
    const result = await tryExpoPushWithTickets(
      env as JarvisEnv & { EXPO_PUSH_ENABLED?: string; EXPO_ACCESS_TOKEN?: string },
      tokens,
      title,
      body,
      { kind: alert.kind, alertId: alert.id },
      fetcher,
    );
    const payload = {
      ...alert.payload,
      push: {
        attemptedAt,
        ok: result.sent,
        tickets: result.tickets,
      },
    };
    await db
      .prepare("UPDATE jarvis_pending_alerts SET payload_json = ? WHERE owner_id = ? AND alert_id = ?")
      .bind(JSON.stringify(payload).slice(0, 8_000), ownerId, alert.id)
      .run();
  } catch {
    // Push is best-effort: delivered_at stays null for the in-app fallback.
  }
}

/**
 * Cron entry point (`crons` in wrangler.json → `scheduled` in [[path]].ts).
 *
 * For every owner whose Jarvis mode is neither `off` nor `quiet` it queues one
 * morning briefing delivery + pending alert inside the routine's 30-minute
 * local window (deduplicated by local date), queues `deadline_soon` alerts
 * from structured `deadline_at` columns only, queues one `skill_job_failed`
 * pending alert per failed terminal job (deduplicated by alert id), optionally
 * sends registered Expo push tokens when EXPO_PUSH_ENABLED is set, then drops
 * deliveries older than the retention window. Alerts always remain in
 * jarvis_pending_alerts for GET /api/jarvis/alerts/pending as the local fallback.
 */
export async function runJarvisScheduled(
  env: JarvisEnv,
  now = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<JarvisScheduledResult> {
  const db = env.AGENT_DB;
  const result: JarvisScheduledResult = {
    ownersScanned: 0,
    briefingsDelivered: 0,
    alertsDelivered: 0,
    expiredDeliveriesRemoved: 0,
    expiredAlertsRemoved: 0,
  };
  if (!db) return result;

  let owners: Array<{ owner_id: string; mode: string }> = [];
  try {
    const rows = await db
      .prepare("SELECT owner_id, mode FROM jarvis_state")
      .all<{ owner_id: string; mode: string }>();
    owners = rows.results ?? [];
  } catch {
    return result;
  }

  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

  for (const owner of owners) {
    if (!isJarvisMode(owner.mode)) continue;
    result.ownersScanned += 1;
    if (!JARVIS_ACTIVE_MODES.includes(owner.mode)) continue; // off + quiet stay silent

    const config = await resolveMorningBriefingConfig(db, owner.owner_id);
    const clock = localClockParts(now, config.timezone);
    if (clock && isInsideBriefingWindow(clock, config.hour, config.minute)) {
      const briefing = await buildJarvisBriefing(db, owner.owner_id, now);
      const title = `Jarvis briefing — ${owner.mode}`;
      const delivered = await insertDelivery(db, {
        ownerId: owner.owner_id,
        kind: "briefing",
        title,
        body: briefing.summary,
        mode: owner.mode,
        sourceRef: `briefing:${clock.dateKey}`,
        now,
      });
      if (delivered) result.briefingsDelivered += 1;
      const alert = await insertPendingAlert(
        db,
        owner.owner_id,
        "briefing",
        {
          title,
          body: briefing.summary,
          date: clock.dateKey,
          at: now.toISOString(),
          mode: owner.mode,
        },
        now,
        { dedupeKey: `briefing-${clock.dateKey}` },
      );
      if (alert) {
        await sendJarvisPushIfEnabled(
          env,
          owner.owner_id,
          title,
          briefing.summary,
          { kind: "briefing", alertId: alert.id },
          fetcher,
        );
      }
    }

    const deadlineQueued = await queueDeadlineSoonAlerts(
      db,
      owner.owner_id,
      insertPendingAlert,
      now,
      config.deadlineHours,
    );
    if (deadlineQueued > 0) {
      await sendJarvisPushIfEnabled(
        env,
        owner.owner_id,
        "Jarvis deadline soon",
        "A confirmed project deadline is within the configured window.",
        { kind: "deadline_soon" },
        fetcher,
      );
    }

    const sponsorQueued = await queueSponsorReplyAlerts(db, owner.owner_id, insertPendingAlert, now);
    if (sponsorQueued > 0) {
      await sendJarvisPushIfEnabled(
        env,
        owner.owner_id,
        "Sponsor reply pending",
        "A confirmed sponsor follow-up is waiting for a reply.",
        { kind: "sponsor_reply_pending" },
        fetcher,
      );
    }

    const internalFailedQueued = await queueInternalSkillJobFailedAlerts(
      db,
      owner.owner_id,
      insertPendingAlert,
      now,
      24,
    );
    if (internalFailedQueued > 0) {
      await sendJarvisPushIfEnabled(
        env,
        owner.owner_id,
        "Internal skill job failed",
        "A confirmed internal skill job failed in the last 24 hours.",
        { kind: "skill_job_failed" },
        fetcher,
      );
    }

    for (const alert of await collectFailedTerminalAlerts(db, owner.owner_id, since)) {
      const queued = await insertFailedJobAlert(db, owner.owner_id, alert, now);
      if (queued) {
        result.alertsDelivered += 1;
        await sendJarvisPushIfEnabled(
          env,
          owner.owner_id,
          alert.title,
          alert.body,
          { kind: "skill_job_failed" },
          fetcher,
        );
      }
    }
  }

  try {
    const cutoff = new Date(now.getTime() - DELIVERY_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const removed = await db
      .prepare("DELETE FROM jarvis_deliveries WHERE created_at < ?")
      .bind(cutoff)
      .run();
    result.expiredDeliveriesRemoved = removed.meta?.changes ?? 0;
  } catch {
    result.expiredDeliveriesRemoved = 0;
  }

  try {
    // Alert retention: drop alerts that were already delivered or dismissed
    // more than the retention window ago. Undelivered rows (including future
    // scheduled ones, whose delivered_at is still NULL) are never touched.
    const cutoff = new Date(now.getTime() - DELIVERY_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const removed = await db
      .prepare(
        `DELETE FROM jarvis_pending_alerts
         WHERE delivered_at IS NOT NULL AND delivered_at < ?
            OR dismissed_at IS NOT NULL AND dismissed_at < ?`,
      )
      .bind(cutoff, cutoff)
      .run();
    result.expiredAlertsRemoved = removed.meta?.changes ?? 0;
  } catch {
    result.expiredAlertsRemoved = 0;
  }

  return result;
}

/* ------------------------------------------------------------- routing */

/**
 * Owner-authenticated Jarvis HTTP surface. Returns `null` for paths outside
 * `/api/jarvis` so the caller can keep routing.
 */
export async function handleJarvisRequest(
  request: Request,
  pathname: string,
  env: JarvisEnv,
  ownerId: string,
  fetcher: typeof fetch = fetch,
): Promise<Response | null> {
  if (!/^\/api\/jarvis(\/|$)/.test(pathname)) {
    return null;
  }

  const db = env.AGENT_DB;
  const storageUnavailable = (): Response =>
    jsonResponse({ code: "JARVIS_STORAGE_UNAVAILABLE", error: "Jarvis state storage is not configured." }, 503);
  const methodNotAllowed = (allowed: string): Response =>
    jsonResponse({ code: "METHOD_NOT_ALLOWED", error: `${allowed} is required.` }, 405);

  /** Route ids are UUIDs we minted; anything else never reaches SQL. */
  const routeId = (raw: string): string | null => {
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return null;
    }
    return decoded.length > 0 && decoded.length <= 128 && /^[A-Za-z0-9_-]+$/.test(decoded) ? decoded : null;
  };

  if (pathname === "/api/jarvis/state") {
    if (request.method === "GET") {
      if (!db) return jsonResponse({ code: "JARVIS_STORAGE_UNAVAILABLE", error: "Jarvis state storage is not configured." }, 503);
      return jsonResponse(await getJarvisState(db, ownerId));
    }
    if (request.method === "POST") {
      if (!db) return jsonResponse({ code: "JARVIS_STORAGE_UNAVAILABLE", error: "Jarvis state storage is not configured." }, 503);
      const body = await readJsonObject(request);
      if (body instanceof Response) return body;
      const unsupported = Object.keys(body).filter((key) => key !== "mode");
      if (unsupported.length > 0) {
        return jsonResponse({ code: "INVALID_STATE", error: `Unsupported state fields: ${unsupported.join(", ")}.` }, 400);
      }
      if (!isJarvisMode(body.mode)) {
        return jsonResponse(
          { code: "INVALID_MODE", error: `mode must be one of: ${JARVIS_MODES.join(", ")}.` },
          400,
        );
      }
      return jsonResponse(await setJarvisState(db, ownerId, body.mode));
    }
    return jsonResponse({ code: "METHOD_NOT_ALLOWED", error: "GET or POST is required." }, 405);
  }

  if (pathname === "/api/jarvis/briefing") {
    if (!db) return jsonResponse({ code: "JARVIS_STORAGE_UNAVAILABLE", error: "Jarvis state storage is not configured." }, 503);
    if (request.method === "GET") {
      return jsonResponse(await buildJarvisBriefing(db, ownerId));
    }
    if (request.method === "POST") {
      const body = await readJsonObject(request);
      if (body instanceof Response) return body;
      const unsupported = Object.keys(body).filter((key) => key !== "action");
      if (unsupported.length > 0) {
        return jsonResponse({ code: "INVALID_ACTION", error: `Unsupported briefing fields: ${unsupported.join(", ")}.` }, 400);
      }
      if (body.action !== undefined && body.action !== "markRead") {
        return jsonResponse({ code: "INVALID_ACTION", error: "action must be markRead." }, 400);
      }
      const marked = await markJarvisDeliveriesRead(db, ownerId);
      return jsonResponse({ markedRead: marked });
    }
    return jsonResponse({ code: "METHOD_NOT_ALLOWED", error: "GET or POST is required." }, 405);
  }

  if (pathname === "/api/jarvis/answer") {
    if (request.method !== "POST") return methodNotAllowed("POST");
    const body = await readJsonObject(request);
    if (body instanceof Response) return body;
    const unsupported = Object.keys(body).filter((key) => key !== "message");
    if (unsupported.length > 0) {
      return jsonResponse({ code: "INVALID_ANSWER", error: `Unsupported answer fields: ${unsupported.join(", ")}.` }, 400);
    }
    if (typeof body.message !== "string") {
      return jsonResponse({ code: "INVALID_ANSWER", error: "message must be a string." }, 400);
    }
    return jsonResponse(await runJarvisAnswer(body.message, env, ownerId, fetcher));
  }

  if (!db) return storageUnavailable();

  // Owner Expo push token registration. Only stores what the phone sends;
  // remote push is sent by sendJarvisPushIfEnabled only when EXPO_PUSH_ENABLED
  // is configured, otherwise alerts stay in jarvis_pending_alerts.
  if (pathname === "/api/jarvis/push-token") {
    if (request.method !== "POST") return methodNotAllowed("POST");
    const body = await readJsonObject(request);
    if (body instanceof Response) return body;
    const unsupported = Object.keys(body).filter((key) => key !== "token" && key !== "platform");
    if (unsupported.length > 0) {
      return jsonResponse({ code: "INVALID_PUSH_TOKEN", error: `Unsupported push-token fields: ${unsupported.join(", ")}.` }, 400);
    }
    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (!token || token.length > 512) {
      return jsonResponse({ code: "INVALID_PUSH_TOKEN", error: "token must be a non-empty string (max 512 characters)." }, 400);
    }
    const platform =
      typeof body.platform === "string" && body.platform.trim()
        ? body.platform.trim().slice(0, 32)
        : "unknown";
    try {
      await upsertPushToken(db, ownerId, token, platform);
    } catch (error) {
      if (isMissingTableError(error, "jarvis_push_tokens")) {
        return jsonResponse(
          { code: "PUSH_TOKEN_STORAGE_UNAVAILABLE", error: "Push token storage is not configured." },
          503,
        );
      }
      return jsonResponse({ code: "PUSH_TOKEN_NOT_SAVED", error: "The push token could not be saved." }, 500);
    }
    return jsonResponse({ registered: true });
  }

  // A read delivers: the first GET returns the pending alerts and stamps
  // delivered_at, so a second GET is empty until something new arrives.
  if (pathname === "/api/jarvis/alerts/pending") {
    if (request.method !== "GET") return methodNotAllowed("GET");
    return jsonResponse(await listAndDeliverPendingAlerts(db, ownerId));
  }

  const dismissMatch = pathname.match(/^\/api\/jarvis\/alerts\/([^/]+)\/dismiss$/);
  if (dismissMatch) {
    if (request.method !== "POST") return methodNotAllowed("POST");
    const alertId = routeId(dismissMatch[1]);
    if (!alertId) return jsonResponse({ code: "INVALID_ALERT_ID", error: "alert id is not valid." }, 400);
    const dismissed = await dismissPendingAlert(db, ownerId, alertId);
    if (!dismissed) {
      return jsonResponse({ code: "ALERT_NOT_FOUND", error: "No such pending alert for this owner." }, 404);
    }
    return jsonResponse({ id: alertId, dismissed: true });
  }

  if (pathname === "/api/jarvis/commitments") {
    if (request.method === "GET") {
      const params = new URL(request.url).searchParams;
      const rawLimit = params.get("limit");
      const rawOffset = params.get("offset");
      const limit = rawLimit === null ? undefined : Number(rawLimit);
      const offset = rawOffset === null ? undefined : Number(rawOffset);
      if (
        (limit !== undefined && (!Number.isFinite(limit) || limit < 1)) ||
        (offset !== undefined && (!Number.isFinite(offset) || offset < 0))
      ) {
        return jsonResponse({ code: "INVALID_COMMITMENT_QUERY", error: "limit must be a positive number and offset a non-negative number." }, 400);
      }
      const query = params.get("q") ?? "";
      return jsonResponse({
        commitments: await listJarvisCommitments(db, ownerId, { query, limit, offset }),
        ...(query ? { query } : {}),
      });
    }
    if (request.method === "POST") {
      const body = await readJsonObject(request);
      if (body instanceof Response) return body;
      const unsupported = Object.keys(body).filter((key) => !["content", "deadlineAt", "deadline"].includes(key));
      if (unsupported.length > 0) {
        return jsonResponse({ code: "INVALID_COMMITMENT", error: `Unsupported commitment fields: ${unsupported.join(", ")}.` }, 400);
      }
      const content = typeof body.content === "string" ? collapse(body.content).slice(0, 4_000) : "";
      if (!content) {
        return jsonResponse({ code: "INVALID_COMMITMENT", error: "content must be a non-empty string (max 4,000 characters)." }, 400);
      }
      if (body.deadlineAt !== undefined && body.deadline !== undefined) {
        return jsonResponse({ code: "INVALID_COMMITMENT", error: "Provide either deadlineAt or deadline, not both." }, 400);
      }
      const parsedDeadline = parseOptionalIsoDeadline(body.deadlineAt !== undefined ? body.deadlineAt : body.deadline);
      if (!parsedDeadline.ok) {
        return jsonResponse({ code: "INVALID_COMMITMENT", error: "deadlineAt must be a valid ISO timestamp when provided." }, 400);
      }
      const memoryId = await insertJarvisCommitment(db, ownerId, content, new Date(), parsedDeadline.iso);
      if (!memoryId) {
        return jsonResponse({ code: "COMMITMENT_NOT_SAVED", error: "The commitment could not be saved." }, 500);
      }
      const now = new Date().toISOString();
      return jsonResponse(
        {
          commitment: {
            id: memoryId,
            content,
            source: "jarvis",
            createdAt: now,
            updatedAt: now,
            ...(parsedDeadline.iso ? { deadlineAt: parsedDeadline.iso } : {}),
          },
        },
        201,
      );
    }
    return methodNotAllowed("GET or POST");
  }

  const commitmentMatch = pathname.match(/^\/api\/jarvis\/commitments\/([^/]+)$/);
  if (commitmentMatch) {
    const memoryId = routeId(commitmentMatch[1]);
    if (!memoryId) return jsonResponse({ code: "INVALID_COMMITMENT_ID", error: "commitment id is not valid." }, 400);
    if (request.method === "PATCH") {
      const body = await readJsonObject(request);
      if (body instanceof Response) return body;
      const unsupported = Object.keys(body).filter((key) => !["content", "deadlineAt", "deadline"].includes(key));
      if (unsupported.length > 0) {
        return jsonResponse({ code: "INVALID_COMMITMENT", error: `Unsupported commitment fields: ${unsupported.join(", ")}.` }, 400);
      }
      const content = typeof body.content === "string" ? collapse(body.content).slice(0, 4_000) : "";
      if (!content) {
        return jsonResponse({ code: "INVALID_COMMITMENT", error: "content must be a non-empty string (max 4,000 characters)." }, 400);
      }
      if (body.deadlineAt !== undefined && body.deadline !== undefined) {
        return jsonResponse({ code: "INVALID_COMMITMENT", error: "Provide either deadlineAt or deadline, not both." }, 400);
      }
      const parsedDeadline = parseOptionalIsoDeadline(body.deadlineAt !== undefined ? body.deadlineAt : body.deadline);
      if (!parsedDeadline.ok) {
        return jsonResponse({ code: "INVALID_COMMITMENT", error: "deadlineAt must be a valid ISO timestamp when provided." }, 400);
      }
      const corrected = await supersedeJarvisCommitment(
        db,
        ownerId,
        memoryId,
        content,
        new Date(),
        parsedDeadline.iso ?? undefined,
      );
      if (!corrected) {
        return jsonResponse({ code: "COMMITMENT_NOT_FOUND", error: "No such confirmed commitment for this owner." }, 404);
      }
      return jsonResponse({ commitment: corrected, supersededId: memoryId });
    }
    if (request.method === "DELETE") {
      const deleted = await softDeleteJarvisCommitment(db, ownerId, memoryId);
      if (!deleted) {
        return jsonResponse({ code: "COMMITMENT_NOT_FOUND", error: "No such confirmed commitment for this owner." }, 404);
      }
      return jsonResponse({ id: memoryId, deleted: true });
    }
    return methodNotAllowed("PATCH or DELETE");
  }

  if (pathname === "/api/jarvis/reminders") {
    if (request.method !== "POST") return methodNotAllowed("POST");
    const body = await readJsonObject(request);
    if (body instanceof Response) return body;
    const unsupported = Object.keys(body).filter((key) => key !== "message" && key !== "title" && key !== "at");
    if (unsupported.length > 0) {
      return jsonResponse({ code: "INVALID_REMINDER", error: `Unsupported reminder fields: ${unsupported.join(", ")}.` }, 400);
    }
    const message = typeof body.message === "string" ? collapse(body.message).slice(0, 2_000) : "";
    if (!message) {
      return jsonResponse({ code: "INVALID_REMINDER", error: "message must be a non-empty string (max 2,000 characters)." }, 400);
    }
    const title = typeof body.title === "string" ? collapse(body.title).slice(0, 200) : "Reminder";
    // Optional `at` (ISO timestamp) schedules the reminder: it stays
    // undelivered until that time, then surfaces via alerts/pending.
    let notBefore: string | null = null;
    if (body.at !== undefined) {
      const parsed = typeof body.at === "string" ? Date.parse(body.at) : NaN;
      if (!Number.isFinite(parsed)) {
        return jsonResponse({ code: "INVALID_REMINDER", error: "at must be a valid ISO timestamp when provided." }, 400);
      }
      notBefore = new Date(parsed).toISOString();
    }
    const alert = await insertPendingAlert(
      db,
      ownerId,
      "reminder",
      { title, message, ...(notBefore ? { at: notBefore } : {}) },
      new Date(),
      { notBefore },
    );
    if (!alert) {
      return jsonResponse({ code: "ALERT_CREATE_FAILED", error: "The reminder alert could not be created." }, 500);
    }
    await attemptExpoPushForAlert(env, ownerId, alert, title, message, fetcher);
    return jsonResponse({ alert }, 201);
  }

  // Owner & user created alerts: the producer for the two kinds nothing else
  // creates. `deadline_soon` needs a future `at` (it becomes the briefing's
  // structured deadline and is delivered 24h before it); `sponsor_reply_pending`
  // is an explicit follow-up the Owner & user asked Jarvis to track — Jarvis
  // never invents sponsor activity, it only queues what was asked for here.
  if (pathname === "/api/jarvis/alerts") {
    if (request.method !== "POST") return methodNotAllowed("POST");
    const body = await readJsonObject(request);
    if (body instanceof Response) return body;
    const unsupported = Object.keys(body).filter((key) => !["kind", "title", "message", "at"].includes(key));
    if (unsupported.length > 0) {
      return jsonResponse({ code: "INVALID_ALERT", error: `Unsupported alert fields: ${unsupported.join(", ")}.` }, 400);
    }
    const kind = body.kind;
    if (kind !== "deadline_soon" && kind !== "sponsor_reply_pending") {
      return jsonResponse({ code: "INVALID_ALERT", error: "kind must be deadline_soon or sponsor_reply_pending." }, 400);
    }
    const title = typeof body.title === "string" ? collapse(body.title).slice(0, 200) : "";
    const message = typeof body.message === "string" ? collapse(body.message).slice(0, 2_000) : "";
    if (!title && !message) {
      return jsonResponse({ code: "INVALID_ALERT", error: "title or message must be a non-empty string." }, 400);
    }
    const now = new Date();
    let atIso: string | null = null;
    if (body.at !== undefined) {
      const parsed = typeof body.at === "string" ? Date.parse(body.at) : NaN;
      if (!Number.isFinite(parsed)) {
        return jsonResponse({ code: "INVALID_ALERT", error: "at must be a valid ISO timestamp when provided." }, 400);
      }
      atIso = new Date(parsed).toISOString();
    }
    if (kind === "deadline_soon") {
      if (!atIso) {
        return jsonResponse({ code: "INVALID_ALERT", error: "at is required for a deadline_soon alert (ISO timestamp of the deadline)." }, 400);
      }
      if (Date.parse(atIso) < now.getTime()) {
        return jsonResponse({ code: "INVALID_ALERT", error: "at must be in the future for a deadline_soon alert." }, 400);
      }
      const deliverAt = new Date(Math.max(now.getTime(), Date.parse(atIso) - 24 * 60 * 60 * 1000)).toISOString();
      const alert = await insertPendingAlert(
        db,
        ownerId,
        kind,
        { title: title || message, ...(message && title ? { message } : {}), at: atIso },
        now,
        { notBefore: deliverAt },
      );
      if (!alert) {
        return jsonResponse({ code: "ALERT_CREATE_FAILED", error: "The deadline alert could not be created." }, 500);
      }
      await attemptExpoPushForAlert(
        env,
        ownerId,
        alert,
        title || message,
        message || title || "Deadline soon",
        fetcher,
      );
      return jsonResponse({ alert }, 201);
    }
    const alert = await insertPendingAlert(
      db,
      ownerId,
      kind,
      { title: title || "Sponsor reply pending", ...(message ? { message } : {}), ...(atIso ? { at: atIso } : {}) },
      now,
      { notBefore: atIso },
    );
    if (!alert) {
      return jsonResponse({ code: "ALERT_CREATE_FAILED", error: "The follow-up alert could not be created." }, 500);
    }
    await attemptExpoPushForAlert(
      env,
      ownerId,
      alert,
      title || "Sponsor reply pending",
      message || "Sponsor reply pending",
      fetcher,
    );
    return jsonResponse({ alert }, 201);
  }

  if (pathname === "/api/jarvis/routines") {
    if (request.method === "GET") {
      const rows = await listPhase2JarvisRoutines(db, ownerId);
      return jsonResponse({
        routines: rows.map((row) => ({
          id: row.routineId,
          name: row.name,
          kind: row.kind,
          schedule: row.schedule,
          active: row.active,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          config: row.config,
        })),
      });
    }
    if (request.method === "POST") {
      const body = await readJsonObject(request);
      if (body instanceof Response) return body;
      const unsupported = Object.keys(body).filter((key) => !["name", "kind", "schedule", "config"].includes(key));
      if (unsupported.length > 0) {
        return jsonResponse({ code: "INVALID_ROUTINE", error: `Unsupported routine fields: ${unsupported.join(", ")}.` }, 400);
      }
      if (isJarvisRoutineConfigKind(body.kind)) {
        const validated = validateRoutineConfig(body.kind, body.config ?? {});
        if (!validated.ok) {
          return jsonResponse(
            { code: "INVALID_ROUTINE_CONFIG", error: `Invalid ${body.kind} config.` },
            400,
          );
        }
        const routine = await upsertJarvisRoutineConfig(db, ownerId, {
          kind: body.kind,
          config: validated.config,
          active: validated.active,
          name: validated.name,
          schedule: validated.schedule,
        });
        if (!routine) {
          return jsonResponse({ code: "ROUTINE_NOT_SAVED", error: "The routine could not be saved." }, 500);
        }
        return jsonResponse({ routine }, 201);
      }
      if (body.config !== undefined) {
        return jsonResponse({ code: "INVALID_ROUTINE_CONFIG", error: "config is only supported for morning_briefing or deadline_threshold routines." }, 400);
      }
      const name = typeof body.name === "string" ? collapse(body.name).slice(0, MAX_ROUTINE_NAME_CHARS) : "";
      if (!name) {
        return jsonResponse({ code: "INVALID_ROUTINE", error: `name must be a non-empty string (max ${MAX_ROUTINE_NAME_CHARS} characters).` }, 400);
      }
      const kind: JarvisRoutineKind = body.kind === undefined ? "briefing" : isJarvisRoutineKind(body.kind) ? body.kind : "briefing";
      if (body.kind !== undefined && !isJarvisRoutineKind(body.kind)) {
        return jsonResponse({ code: "INVALID_ROUTINE", error: `kind must be one of: ${JARVIS_ROUTINE_KINDS.join(", ")}.` }, 400);
      }
      const schedule =
        typeof body.schedule === "string" && collapse(body.schedule) ? collapse(body.schedule).slice(0, MAX_ROUTINE_SCHEDULE_CHARS) : null;
      if (body.schedule !== undefined && body.schedule !== null && typeof body.schedule !== "string") {
        return jsonResponse({ code: "INVALID_ROUTINE", error: "schedule must be a string or null." }, 400);
      }
      const routine = await insertJarvisRoutine(db, ownerId, { name, kind, schedule });
      if (!routine) {
        return jsonResponse({ code: "ROUTINE_NOT_SAVED", error: "The routine could not be saved." }, 500);
      }
      return jsonResponse({ routine }, 201);
    }
    return methodNotAllowed("GET or POST");
  }

  const routineMatch = pathname.match(/^\/api\/jarvis\/routines\/([^/]+)$/);
  if (routineMatch) {
    const routineId = routeId(routineMatch[1]);
    if (!routineId) return jsonResponse({ code: "INVALID_ROUTINE_ID", error: "routine id is not valid." }, 400);
    if (request.method === "PATCH") {
      const body = await readJsonObject(request);
      if (body instanceof Response) return body;
      const unsupported = Object.keys(body).filter((key) => !["name", "kind", "schedule", "active", "config"].includes(key));
      if (unsupported.length > 0) {
        return jsonResponse({ code: "INVALID_ROUTINE", error: `Unsupported routine fields: ${unsupported.join(", ")}.` }, 400);
      }
      if (Object.keys(body).length === 0) {
        return jsonResponse({ code: "INVALID_ROUTINE", error: "At least one routine field is required." }, 400);
      }
      if (body.active !== undefined && typeof body.active !== "boolean") {
        return jsonResponse({ code: "INVALID_ROUTINE", error: "active must be a boolean." }, 400);
      }
      if (body.config !== undefined || isJarvisRoutineConfigKind(body.kind)) {
        const existing = (await listPhase2JarvisRoutines(db, ownerId)).find((row) => row.routineId === routineId);
        if (!existing) {
          return jsonResponse({ code: "ROUTINE_NOT_FOUND", error: "No such routine for this owner." }, 404);
        }
        const kind = isJarvisRoutineConfigKind(body.kind)
          ? body.kind
          : isJarvisRoutineConfigKind(existing.kind)
            ? existing.kind
            : null;
        if (!kind) {
          return jsonResponse({ code: "INVALID_ROUTINE_CONFIG", error: "config is only supported for morning_briefing or deadline_threshold routines." }, 400);
        }
        if (body.config !== undefined && (!body.config || typeof body.config !== "object" || Array.isArray(body.config))) {
          return jsonResponse({ code: "INVALID_ROUTINE_CONFIG", error: "config must be an object." }, 400);
        }
        const merged = { ...existing.config, ...((body.config as Record<string, unknown> | undefined) ?? {}) };
        const validated = validateRoutineConfig(kind, merged);
        if (!validated.ok) {
          return jsonResponse({ code: "INVALID_ROUTINE_CONFIG", error: `Invalid ${kind} config.` }, 400);
        }
        const routine = await upsertJarvisRoutineConfig(db, ownerId, {
          routineId,
          kind,
          config: validated.config,
          active: typeof body.active === "boolean" ? body.active : validated.active,
          name: validated.name,
          schedule: validated.schedule,
        });
        if (!routine) {
          return jsonResponse({ code: "ROUTINE_NOT_FOUND", error: "No such routine for this owner." }, 404);
        }
        return jsonResponse({ routine });
      }
      const patch: { name?: string; kind?: JarvisRoutineKind; schedule?: string | null; active?: boolean } = {};
      if (body.name !== undefined) {
        const name = typeof body.name === "string" ? collapse(body.name).slice(0, MAX_ROUTINE_NAME_CHARS) : "";
        if (!name) {
          return jsonResponse({ code: "INVALID_ROUTINE", error: `name must be a non-empty string (max ${MAX_ROUTINE_NAME_CHARS} characters).` }, 400);
        }
        patch.name = name;
      }
      if (body.kind !== undefined) {
        if (!isJarvisRoutineKind(body.kind)) {
          return jsonResponse({ code: "INVALID_ROUTINE", error: `kind must be one of: ${JARVIS_ROUTINE_KINDS.join(", ")}.` }, 400);
        }
        patch.kind = body.kind;
      }
      if (body.schedule !== undefined) {
        if (body.schedule !== null && typeof body.schedule !== "string") {
          return jsonResponse({ code: "INVALID_ROUTINE", error: "schedule must be a string or null." }, 400);
        }
        patch.schedule =
          typeof body.schedule === "string" && collapse(body.schedule) ? collapse(body.schedule).slice(0, MAX_ROUTINE_SCHEDULE_CHARS) : null;
      }
      if (body.active !== undefined) {
        if (typeof body.active !== "boolean") {
          return jsonResponse({ code: "INVALID_ROUTINE", error: "active must be a boolean." }, 400);
        }
        patch.active = body.active;
      }
      const routine = await updateJarvisRoutine(db, ownerId, routineId, patch);
      if (!routine) {
        return jsonResponse({ code: "ROUTINE_NOT_FOUND", error: "No such routine for this owner." }, 404);
      }
      return jsonResponse({ routine });
    }
    if (request.method === "DELETE") {
      const deleted = await deleteJarvisRoutine(db, ownerId, routineId);
      if (!deleted) {
        return jsonResponse({ code: "ROUTINE_NOT_FOUND", error: "No such routine for this owner." }, 404);
      }
      return jsonResponse({ id: routineId, deleted: true });
    }
    return methodNotAllowed("PATCH or DELETE");
  }

  return jsonResponse({ code: "NOT_FOUND", error: "Unknown Jarvis endpoint." }, 404);
}
