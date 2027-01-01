/**
 * Jarvis all-in-one — Phase 1 server slice.
 *
 * Three owner-authenticated endpoints plus the cron entry point:
 *
 *   GET/POST /api/jarvis/state       Jarvis mode (off/ambient/listening/working/alert/quiet)
 *   GET/POST /api/jarvis/briefing    Read-only briefing + unread proactive deliveries
 *   POST    /api/jarvis/answer       Single orchestrated answer router
 *   scheduled()                      Cron: briefing + proactive alert delivery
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

export async function markJarvisDeliveriesRead(db: D1Database, ownerId: string, now = new Date()): Promise<number> {
  const result = await db
    .prepare("UPDATE jarvis_deliveries SET read_at = ? WHERE owner_id = ? AND read_at IS NULL")
    .bind(now.toISOString(), ownerId)
    .run();
  return result.meta?.changes ?? 0;
}

/* ------------------------------------------------------ pending alerts */

/**
 * Returns the owner's undelivered, undismissed alerts and marks them
 * delivered in the same request: reading an alert *is* the delivery.
 */
export async function listAndDeliverPendingAlerts(
  db: D1Database,
  ownerId: string,
  now = new Date(),
): Promise<{ alerts: JarvisPendingAlert[]; deliveredNow: number }> {
  const rows = await db
    .prepare(
      `SELECT alert_id, kind, payload_json, created_at
       FROM jarvis_pending_alerts
       WHERE owner_id = ? AND delivered_at IS NULL AND dismissed_at IS NULL
       ORDER BY created_at DESC
       LIMIT 50`,
    )
    .bind(ownerId)
    .all<{ alert_id: string; kind: string; payload_json: string; created_at: string }>();

  const alerts: JarvisPendingAlert[] = (rows.results ?? []).map((row) => ({
    id: row.alert_id,
    kind: row.kind,
    payload: parsePayload(row.payload_json),
    createdAt: row.created_at,
  }));

  const update = await db
    .prepare(
      "UPDATE jarvis_pending_alerts SET delivered_at = ? WHERE owner_id = ? AND delivered_at IS NULL AND dismissed_at IS NULL",
    )
    .bind(now.toISOString(), ownerId)
    .run();

  return { alerts, deliveredNow: update.meta?.changes ?? 0 };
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
  kind: JarvisAlertKind,
  payload: Record<string, unknown>,
  now = new Date(),
): Promise<JarvisPendingAlert> {
  const alertId = crypto.randomUUID();
  const createdAt = now.toISOString();
  await db
    .prepare(
      `INSERT INTO jarvis_pending_alerts (alert_id, owner_id, kind, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(alertId, ownerId, kind, JSON.stringify(payload ?? {}).slice(0, 8_000), createdAt)
    .run();
  return { id: alertId, kind, payload: payload ?? {}, createdAt };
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

export interface JarvisCommitment {
  id: string;
  content: string;
  source: string;
  createdAt: string;
  updatedAt: string;
}

/** Confirmed, non-deleted commitments for this owner (recall list). */
export async function listJarvisCommitments(
  db: D1Database,
  ownerId: string,
  limit = 50,
): Promise<JarvisCommitment[]> {
  const rows = await db
    .prepare(
      `SELECT memory_id, content, source, created_at, updated_at
       FROM agent_project_memory
       WHERE owner_id = ? AND category = 'commitment' AND confirmed = 1 AND deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT ?`,
    )
    .bind(ownerId, limit)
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
export async function supersedeJarvisCommitment(
  db: D1Database,
  ownerId: string,
  memoryId: string,
  content: string,
  now = new Date(),
): Promise<JarvisCommitment | null> {
  const existing = await getCommitment(db, ownerId, memoryId);
  if (!existing) return null;
  const superseded = await softDeleteJarvisCommitment(db, ownerId, memoryId, now);
  if (!superseded) return null;
  const newId = await insertJarvisCommitment(db, ownerId, content, now);
  if (!newId) return null;
  const created = await getCommitment(db, ownerId, newId);
  return created;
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
}

function hourKey(now: Date): string {
  return `${now.toISOString().slice(0, 13)}`;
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

/**
 * Cron entry point (`crons` in wrangler.json → `scheduled` in [[path]].ts).
 *
 * For every owner whose Jarvis mode is neither `off` nor `quiet` it stores one
 * briefing per hour (deduplicated by `source_ref`), queues one
 * `skill_job_failed` pending alert per failed terminal job (deduplicated by
 * alert id, so a job is never queued twice), then drops deliveries older than
 * the retention window. Briefings surface through GET /api/jarvis/briefing
 * (markRead via POST); failed-job alerts surface through
 * GET /api/jarvis/alerts/pending and are dismissed per alert.
 */
export async function runJarvisScheduled(env: JarvisEnv, now = new Date()): Promise<JarvisScheduledResult> {
  const db = env.AGENT_DB;
  const result: JarvisScheduledResult = {
    ownersScanned: 0,
    briefingsDelivered: 0,
    alertsDelivered: 0,
    expiredDeliveriesRemoved: 0,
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

    const briefing = await buildJarvisBriefing(db, owner.owner_id, now);
    const delivered = await insertDelivery(db, {
      ownerId: owner.owner_id,
      kind: "briefing",
      title: `Jarvis briefing — ${owner.mode}`,
      body: briefing.summary,
      mode: owner.mode,
      sourceRef: `briefing:${hourKey(now)}`,
      now,
    });
    if (delivered) result.briefingsDelivered += 1;

    for (const alert of await collectFailedTerminalAlerts(db, owner.owner_id, since)) {
      const queued = await insertFailedJobAlert(db, owner.owner_id, alert, now);
      if (queued) result.alertsDelivered += 1;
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
      return jsonResponse({ commitments: await listJarvisCommitments(db, ownerId) });
    }
    if (request.method === "POST") {
      const body = await readJsonObject(request);
      if (body instanceof Response) return body;
      const unsupported = Object.keys(body).filter((key) => key !== "content");
      if (unsupported.length > 0) {
        return jsonResponse({ code: "INVALID_COMMITMENT", error: `Unsupported commitment fields: ${unsupported.join(", ")}.` }, 400);
      }
      const content = typeof body.content === "string" ? collapse(body.content).slice(0, 4_000) : "";
      if (!content) {
        return jsonResponse({ code: "INVALID_COMMITMENT", error: "content must be a non-empty string (max 4,000 characters)." }, 400);
      }
      const memoryId = await insertJarvisCommitment(db, ownerId, content);
      if (!memoryId) {
        return jsonResponse({ code: "COMMITMENT_NOT_SAVED", error: "The commitment could not be saved." }, 500);
      }
      const now = new Date().toISOString();
      return jsonResponse({ commitment: { id: memoryId, content, source: "jarvis", createdAt: now, updatedAt: now } }, 201);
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
      const unsupported = Object.keys(body).filter((key) => key !== "content");
      if (unsupported.length > 0) {
        return jsonResponse({ code: "INVALID_COMMITMENT", error: `Unsupported commitment fields: ${unsupported.join(", ")}.` }, 400);
      }
      const content = typeof body.content === "string" ? collapse(body.content).slice(0, 4_000) : "";
      if (!content) {
        return jsonResponse({ code: "INVALID_COMMITMENT", error: "content must be a non-empty string (max 4,000 characters)." }, 400);
      }
      const corrected = await supersedeJarvisCommitment(db, ownerId, memoryId, content);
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
    const unsupported = Object.keys(body).filter((key) => key !== "message" && key !== "title");
    if (unsupported.length > 0) {
      return jsonResponse({ code: "INVALID_REMINDER", error: `Unsupported reminder fields: ${unsupported.join(", ")}.` }, 400);
    }
    const message = typeof body.message === "string" ? collapse(body.message).slice(0, 2_000) : "";
    if (!message) {
      return jsonResponse({ code: "INVALID_REMINDER", error: "message must be a non-empty string (max 2,000 characters)." }, 400);
    }
    const title = typeof body.title === "string" ? collapse(body.title).slice(0, 200) : "Reminder";
    const alert = await insertPendingAlert(db, ownerId, "reminder", { title, message });
    return jsonResponse({ alert }, 201);
  }

  return jsonResponse({ code: "NOT_FOUND", error: "Unknown Jarvis endpoint." }, 404);
}
