import assert from "node:assert/strict";
import test from "node:test";
import {
  JARVIS_MODES,
  buildJarvisBriefing,
  buildJarvisChatContextBlock,
  getJarvisState,
  handleJarvisRequest,
  insertPendingAlert,
  runJarvisAnswer,
  runJarvisScheduled,
  selectJarvisRoute,
  setJarvisState,
} from "./jarvisState.ts";
import type { JarvisEnv } from "./jarvisState.ts";
import type { D1Database, D1PreparedStatement } from "./agentStorage.ts";
import {
  buildJarvisChatContextBlock as buildPhase2ChatContextBlock,
  listJarvisRoutines as listPhase2JarvisRoutines,
  listPushTokens,
  tryExpoPush,
  upsertMorningBriefingRoutine,
  upsertPushToken,
} from "./jarvisPhase2.ts";
import { buildJarvisChatContextBlock as buildInjectableChatContextBlock } from "./jarvisChatInject.ts";

type Row = Record<string, any>;

/**
 * Minimal in-memory D1 double that dispatches on the SQL text. It only
 * implements the statements jarvisState.ts issues, so any new query added
 * later fails loudly (returns null/[]) instead of silently passing.
 */
class JarvisD1 implements D1Database {
  statements: Array<{ sql: string; values: unknown[] }> = [];
  stateRow: Row | null = null;
  owners: Array<{ owner_id: string; mode: string }> = [];
  counts = { memory: 0, routines: 0, skills: 0 };
  commitments: string[] = [];
  deliveries: Row[] = [];
  failedJobs: Row[] = [];
  pendingAlerts: Row[] = [];
  routines: Row[] = [];
  memories: Row[] = [];
  pushTokens: Row[] = [];
  internalSkillJobs: Row[] = [];
  githubLogin: string | null = null;
  /** Simulates a Worker whose migrations have not been applied yet. */
  failCounts = false;
  failDedupeKey = false;
  failDeadlineAtInsert = false;
  failPushTokens = false;
  forceInsertNoChange = false;
  private readonly refs = new Set<string>();

  prepare(sql: string): D1PreparedStatement {
    const owner = this;
    const statement = {
      sql,
      values: [] as unknown[],
      bind(...values: unknown[]) {
        // Mutate in place: the statements log keeps a reference to this array.
        statement.values.length = 0;
        statement.values.push(...values);
        return statement;
      },
      async first<T>() {
        return owner.firstFor(sql, statement.values) as T | null;
      },
      async all<T>() {
        return { success: true, results: owner.allFor(sql, statement.values) as T[] };
      },
      async run() {
        return { success: true, meta: { changes: owner.runFor(sql, statement.values) } };
      },
    };
    this.statements.push({ sql, values: statement.values });
    return statement as unknown as D1PreparedStatement;
  }

  get lastSql(): string {
    return this.statements.at(-1)?.sql ?? "";
  }

  private firstFor(sql: string, values: unknown[]): Row | null {
    if (/SELECT mode, updated_at FROM jarvis_state/.test(sql)) return this.stateRow;
    if (/SELECT deadline_at FROM agent_project_memory/.test(sql)) {
      const memoryId = typeof values[1] === "string" ? (values[1] as string) : null;
      return this.memories.find((row) => row.owner_id === values[0] && row.memory_id === memoryId) ?? null;
    }
    if (/SELECT github_login FROM github_connections/.test(sql)) {
      if (this.failCounts) throw new Error("no such table: github_connections");
      return this.githubLogin ? { github_login: this.githubLogin } : null;
    }
    if (/SELECT enabled FROM internal_skill_settings/.test(sql)) return null;
    if (/SELECT COUNT\(\*\) AS total FROM/.test(sql)) {
      if (this.failCounts) throw new Error("no such table");
      if (/agent_project_memory/.test(sql)) return { total: this.counts.memory };
      if (/jarvis_routines/.test(sql)) {
        // Legacy tests seed `counts.routines` directly; once a test manages
        // real routine rows, the count comes from those rows instead.
        return { total: this.routines.length > 0 ? this.routines.filter((row) => row.active === 1).length : this.counts.routines };
      }
      if (/internal_skill_settings/.test(sql)) return { total: this.counts.skills };
      if (/jarvis_pending_alerts/.test(sql)) {
        const ownerId = typeof values[0] === "string" ? (values[0] as string) : null;
        if (sql.includes("not_before >")) {
          const dueAfter = typeof values[1] === "string" ? (values[1] as string) : "";
          return {
            total: this.pendingAlerts.filter(
              (row) => (!ownerId || row.owner_id === ownerId) && !row.delivered_at && !row.dismissed_at && row.not_before && row.not_before > dueAfter,
            ).length,
          };
        }
        return {
          total: this.pendingAlerts.filter(
            (row) => (!ownerId || row.owner_id === ownerId) && !row.delivered_at && !row.dismissed_at,
          ).length,
        };
      }
      return { total: 0 };
    }
    if (/INSERT INTO agent_projects/.test(sql)) return { project_id: "project-jarvis" };
    return null;
  }

  private allFor(sql: string, values: unknown[]): Row[] {
    if (this.failCounts && /FROM (jarvis_deliveries|agent_project_memory|terminal_jobs|jarvis_pending_alerts)/.test(sql)) {
      throw new Error("no such table");
    }
    if (this.failPushTokens && /FROM jarvis_push_tokens/.test(sql)) {
      throw new Error("no such table: jarvis_push_tokens");
    }
    if (/FROM jarvis_push_tokens/.test(sql)) {
      const ownerId = typeof values[0] === "string" ? (values[0] as string) : null;
      return this.pushTokens.filter((row) => (ownerId ? row.owner_id === ownerId : true));
    }
    if (/FROM internal_skill_jobs/.test(sql)) {
      const ownerId = typeof values[0] === "string" ? (values[0] as string) : null;
      const since = typeof values[1] === "string" ? (values[1] as string) : "";
      return this.internalSkillJobs
        .filter((row) => (ownerId ? row.owner_id === ownerId : true))
        .filter((row) => row.status === "failed" && row.updated_at >= since)
        .slice(0, 20);
    }
    if (/SELECT memory_id, content\s+FROM agent_project_memory/.test(sql) && /sponsor_reply_pending/.test(sql)) {
      const ownerId = typeof values[0] === "string" ? (values[0] as string) : null;
      return this.memories
        .filter((row) => (ownerId ? row.owner_id === ownerId : true))
        .filter((row) => row.confirmed === 1 && !row.deleted_at && row.category === "sponsor_reply_pending")
        .slice(0, 20);
    }
    if (/SELECT memory_id, content, deadline_at/.test(sql) && /agent_project_memory/.test(sql)) {
      const ownerId = typeof values[0] === "string" ? (values[0] as string) : null;
      const from = typeof values[1] === "string" ? (values[1] as string) : "";
      const until = typeof values[2] === "string" ? (values[2] as string) : "";
      return this.memories
        .filter((row) => (ownerId ? row.owner_id === ownerId : true))
        .filter((row) => row.confirmed === 1 && !row.deleted_at && typeof row.deadline_at === "string")
        .filter((row) => row.deadline_at >= from && row.deadline_at <= until)
        .slice(0, 20);
    }
    if (/SELECT owner_id, mode FROM jarvis_state/.test(sql)) return this.owners;
    if (/FROM jarvis_pending_alerts/.test(sql)) {
      // Deadline list and pending-alert list are both plain SELECTs here;
      // owner_id is always the first bound parameter in both statements.
      const ownerId = typeof values[0] === "string" ? (values[0] as string) : null;
      const limit = typeof values.at(-1) === "number" ? (values.at(-1) as number) : 50;
      const dueBefore = sql.includes("not_before <=") && typeof values[1] === "string" ? (values[1] as string) : null;
      return this.pendingAlerts
        .filter((row) => (ownerId ? row.owner_id === ownerId : true))
        .filter((row) => (sql.includes("kind = 'deadline_soon'") ? row.kind === "deadline_soon" : true))
        .filter((row) => (sql.includes("delivered_at IS NULL") ? !row.delivered_at : true))
        .filter((row) => (sql.includes("dismissed_at IS NULL") ? !row.dismissed_at : true))
        .filter((row) => (dueBefore ? !row.not_before || row.not_before <= dueBefore : true))
        .slice(0, limit);
    }
    if (/FROM jarvis_routines/.test(sql)) {
      const ownerId = typeof values[0] === "string" ? (values[0] as string) : null;
      const routineId = sql.includes("routine_id = ?") && typeof values[1] === "string" ? (values[1] as string) : null;
      return this.routines
        .filter((row) => (ownerId ? row.owner_id === ownerId : true))
        .filter((row) => (routineId ? row.routine_id === routineId : true))
        .slice(0, 100);
    }
    if (/SELECT memory_id, content, source, created_at, updated_at/.test(sql) && /agent_project_memory/.test(sql)) {
      // Single-row lookup binds (owner_id, memory_id); the list binds
      // (owner_id, [like-pattern,] limit, offset). Never cross owners.
      const ownerId = typeof values[0] === "string" ? (values[0] as string) : null;
      let rows = this.memories.filter(
        (row) => (ownerId ? row.owner_id === ownerId : true) && row.category === "commitment" && row.confirmed === 1 && !row.deleted_at,
      );
      if (sql.includes("memory_id = ?")) {
        const memoryId = typeof values[1] === "string" ? (values[1] as string) : null;
        return rows.filter((row) => (memoryId ? row.memory_id === memoryId : true));
      }
      let index = 1;
      if (sql.includes("LIKE ?")) {
        const pattern = typeof values[index] === "string" ? (values[index] as string) : "";
        index += 1;
        const needle = pattern.replace(/^%/, "").replace(/%$/, "").replace(/\\(.)/g, "$1").toLowerCase();
        rows = rows.filter((row) => String(row.content).toLowerCase().includes(needle));
      }
      const limit = typeof values[index] === "number" ? (values[index] as number) : 50;
      const offset = typeof values[index + 1] === "number" ? (values[index + 1] as number) : 0;
      return rows.slice(offset, offset + limit);
    }
    if (/SELECT content/.test(sql) && /agent_project_memory/.test(sql)) {
      return this.commitments.map((content) => ({ content }));
    }
    if (/FROM jarvis_deliveries/.test(sql)) {
      const limit = typeof values[1] === "number" ? values[1] : 50;
      return this.deliveries.filter((row) => !row.read_at).slice(0, limit);
    }
    if (/FROM terminal_jobs/.test(sql)) return this.failedJobs;
    return [];
  }

  private runFor(sql: string, values: unknown[]): number {
    if (/INSERT INTO jarvis_state/.test(sql)) {
      this.stateRow = { mode: values[1], updated_at: values[2] };
      this.owners = [{ owner_id: String(values[0]), mode: String(values[1]) }];
      return 1;
    }
    if (/INSERT (?:OR IGNORE )?INTO jarvis_pending_alerts/.test(sql)) {
      if (sql.includes("dedupe_key") && this.failDedupeKey) {
        throw new Error("no such column: dedupe_key");
      }
      if (this.forceInsertNoChange) return 0;
      const alertId = String(values[0]);
      const dedupeKey = values[6] !== undefined && values[6] !== null ? String(values[6]) : null;
      // PRIMARY KEY alert_id + UNIQUE (owner_id, dedupe_key): repeated inserts are ignored.
      if (this.pendingAlerts.some((row) => row.alert_id === alertId)) return 0;
      if (dedupeKey && this.pendingAlerts.some((row) => row.owner_id === values[1] && row.dedupe_key === dedupeKey)) {
        return 0;
      }
      this.pendingAlerts.push({
        alert_id: alertId,
        owner_id: values[1],
        kind: values[2],
        payload_json: values[3],
        created_at: values[4],
        not_before: values[5] ?? null,
        dedupe_key: dedupeKey,
        delivered_at: null,
        dismissed_at: null,
      });
      return 1;
    }
    if (/INSERT INTO jarvis_push_tokens/.test(sql)) {
      if (this.failPushTokens) throw new Error("no such table: jarvis_push_tokens");
      const token = String(values[1]);
      const existing = this.pushTokens.find((row) => row.owner_id === values[0] && row.token === token);
      if (existing) {
        existing.platform = String(values[2]);
        existing.updated_at = values[4];
        return 0;
      }
      this.pushTokens.push({
        owner_id: values[0],
        token,
        platform: String(values[2]),
        created_at: values[3],
        updated_at: values[4],
      });
      return 1;
    }
    if (/INSERT INTO jarvis_routines/.test(sql)) {
      if (sql.includes("config_json")) {
        const fixedKind = sql.includes("'briefing'");
        this.routines.push({
          routine_id: values[0],
          owner_id: values[1],
          name: values[2],
          kind: fixedKind ? "briefing" : String(values[3]),
          schedule: fixedKind ? values[3] : values[4],
          active: fixedKind ? values[4] : values[5],
          created_at: fixedKind ? values[5] : values[6],
          updated_at: fixedKind ? values[6] : values[7],
          config_json: (fixedKind ? values[7] : values[8]) ?? "{}",
        });
        return 1;
      }
      this.routines.push({
        routine_id: values[0],
        owner_id: values[1],
        name: values[2],
        kind: values[3],
        schedule: values[4],
        active: 1,
        created_at: values[5],
        updated_at: values[6],
      });
      return 1;
    }
    if (/UPDATE jarvis_routines/.test(sql)) {
      if (sql.includes("config_json")) {
        const row = this.routines.find((entry) => entry.owner_id === values[6] && entry.routine_id === values[5]);
        if (!row) return 0;
        row.active = values[0];
        row.config_json = values[1];
        row.updated_at = values[2];
        row.name = values[3];
        row.schedule = values[4];
        return 1;
      }
      const row = this.routines.find((entry) => entry.owner_id === values[5] && entry.routine_id === values[6]);
      if (!row) return 0;
      row.name = values[0];
      row.kind = values[1];
      row.schedule = values[2];
      row.active = values[3];
      row.updated_at = values[4];
      return 1;
    }
    if (/DELETE FROM jarvis_routines/.test(sql)) {
      const before = this.routines.length;
      this.routines = this.routines.filter((row) => !(row.owner_id === values[0] && row.routine_id === values[1]));
      return before - this.routines.length;
    }
    if (/DELETE FROM jarvis_pending_alerts/.test(sql)) {
      const cutoff = String(values[0] ?? "");
      const before = this.pendingAlerts.length;
      this.pendingAlerts = this.pendingAlerts.filter(
        (row) => !((row.delivered_at && row.delivered_at < cutoff) || (row.dismissed_at && row.dismissed_at < cutoff)),
      );
      return before - this.pendingAlerts.length;
    }
    if (/UPDATE jarvis_pending_alerts SET delivered_at/.test(sql)) {
      const dueBefore = sql.includes("not_before <=") && typeof values[2] === "string" ? (values[2] as string) : null;
      let changed = 0;
      for (const row of this.pendingAlerts) {
        const due = !dueBefore || !row.not_before || row.not_before <= dueBefore;
        if (due && row.owner_id === values[1] && !row.delivered_at && !row.dismissed_at) {
          row.delivered_at = values[0];
          changed += 1;
        }
      }
      return changed;
    }
    if (/UPDATE jarvis_pending_alerts SET payload_json/.test(sql)) {
      const row = this.pendingAlerts.find((entry) => entry.owner_id === values[1] && entry.alert_id === values[2]);
      if (row) row.payload_json = values[0];
      return row ? 1 : 0;
    }
    if (/UPDATE jarvis_pending_alerts SET dismissed_at/.test(sql)) {
      let changed = 0;
      for (const row of this.pendingAlerts) {
        if (row.owner_id === values[1] && row.alert_id === values[2] && !row.dismissed_at) {
          row.dismissed_at = values[0];
          changed += 1;
        }
      }
      return changed;
    }
    if (/INSERT INTO jarvis_deliveries/.test(sql)) {
      const key = `${String(values[1])}|${String(values[6])}`;
      if (this.refs.has(key)) return 0; // ON CONFLICT (owner_id, source_ref) DO NOTHING
      this.refs.add(key);
      this.deliveries.push({
        delivery_id: values[0],
        owner_id: values[1],
        kind: values[2],
        title: values[3],
        body: values[4],
        mode: values[5],
        source_ref: values[6],
        created_at: values[7],
        read_at: null,
      });
      return 1;
    }
    if (/UPDATE jarvis_deliveries SET read_at/.test(sql)) {
      let changed = 0;
      for (const row of this.deliveries) {
        if (!row.read_at) {
          row.read_at = values[0];
          changed += 1;
        }
      }
      return changed;
    }
    if (/INSERT INTO agent_project_memory/.test(sql) && /confirmed/.test(sql)) {
      if (sql.includes("deadline_at") && this.failDeadlineAtInsert) {
        throw new Error("no such column: deadline_at");
      }
      this.memories.push({
        memory_id: values[0],
        owner_id: values[1],
        project_id: values[2],
        category: "commitment",
        content: values[3],
        source: "jarvis",
        confirmed: 1,
        created_at: values[4],
        updated_at: values[5],
        deadline_at: sql.includes("deadline_at") ? (values[6] ?? null) : null,
        deleted_at: null,
      });
      return 1;
    }
    if (/INSERT INTO agent_project_memory/.test(sql)) return 1;
    if (/UPDATE agent_project_memory\s+SET deleted_at/.test(sql)) {
      let changed = 0;
      for (const row of this.memories) {
        if (row.owner_id === values[2] && row.memory_id === values[3] && row.category === "commitment" && !row.deleted_at) {
          row.deleted_at = values[0];
          row.updated_at = values[1];
          changed += 1;
        }
      }
      return changed;
    }
    if (/DELETE FROM jarvis_deliveries/.test(sql)) return 0;
    return 1;
  }
}

const OWNER = "owner-verified";

function envWith(db: JarvisD1 | undefined, extra: Partial<JarvisEnv> = {}): JarvisEnv {
  return { ...(db ? { AGENT_DB: db } : {}), ...extra } as JarvisEnv;
}

function jsonRequest(path: string, body: unknown, method = "POST"): Request {
  return new Request(`https://worker.example${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/* --------------------------------------------------------------- state */

test("jarvis state falls back to off when the owner never turned Jarvis on", async () => {
  const db = new JarvisD1();
  assert.deepEqual(await getJarvisState(db, OWNER), { mode: "off", updatedAt: null });
  assert.equal(db.lastSql, "SELECT mode, updated_at FROM jarvis_state WHERE owner_id = ?");
  assert.deepEqual(db.statements.at(-1)?.values, [OWNER]);
});

test("jarvis state treats an unknown stored mode as off, never as active", async () => {
  const db = new JarvisD1();
  db.stateRow = { mode: "chaos", updated_at: "2026-12-01T00:00:00.000Z" };
  assert.equal((await getJarvisState(db, OWNER)).mode, "off");
});

test("jarvis state POST persists a validated mode and rejects everything else", async () => {
  const db = new JarvisD1();
  const ok = await handleJarvisRequest(jsonRequest("/api/jarvis/state", { mode: "ambient" }), "/api/jarvis/state", envWith(db), OWNER);
  assert.equal(ok?.status, 200);
  assert.deepEqual(await ok?.json(), { mode: "ambient", updatedAt: db.stateRow?.updated_at });
  assert.match(db.lastSql, /INSERT INTO jarvis_state/);
  assert.equal(db.statements.at(-1)?.values[0], OWNER, "state must be written for the verified owner only");

  const badMode = await handleJarvisRequest(jsonRequest("/api/jarvis/state", { mode: "banana" }), "/api/jarvis/state", envWith(db), OWNER);
  assert.equal(badMode?.status, 400);
  const extra = await handleJarvisRequest(jsonRequest("/api/jarvis/state", { mode: "off", ownerId: OWNER }), "/api/jarvis/state", envWith(db), OWNER);
  assert.equal(extra?.status, 400, "the client must never choose the owner");
  const wrongType = await handleJarvisRequest(
    new Request("https://worker.example/api/jarvis/state", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ mode: "off" }),
    }),
    "/api/jarvis/state",
    envWith(db),
    OWNER,
  );
  assert.equal(wrongType?.status, 415);
  assert.equal(
    db.statements.filter((statement) => /INSERT INTO jarvis_state/.test(statement.sql)).length,
    1,
    "a rejected payload must not write state",
  );
});

test("jarvis state validates method and storage availability", async () => {
  assert.equal(
    (await handleJarvisRequest(new Request("https://worker.example/api/jarvis/state"), "/api/jarvis/state", envWith(undefined), OWNER))?.status,
    503,
  );
  const db = new JarvisD1();
  assert.equal(
    (await handleJarvisRequest(new Request("https://worker.example/api/jarvis/state", { method: "DELETE" }), "/api/jarvis/state", envWith(db), OWNER))?.status,
    405,
  );
});

test("setJarvisState writes the owner-scoped upsert", async () => {
  const db = new JarvisD1();
  await setJarvisState(db, OWNER, "quiet", new Date("2026-12-31T10:00:00.000Z"));
  assert.equal(db.stateRow?.mode, "quiet");
  assert.equal(db.stateRow?.updated_at, "2026-12-31T10:00:00.000Z");
  assert.match(db.lastSql, /ON CONFLICT\(owner_id\) DO UPDATE SET mode = excluded\.mode/);
});

test("every documented Jarvis mode is accepted by the state validator", () => {
  assert.deepEqual([...JARVIS_MODES], ["off", "ambient", "listening", "working", "alert", "quiet"]);
});

/* ------------------------------------------------------------ briefing */

test("jarvis briefing reports real counts, unread deliveries and commitments", async () => {
  const db = new JarvisD1();
  db.stateRow = { mode: "ambient", updated_at: "2026-12-31T09:00:00.000Z" };
  db.counts = { memory: 4, routines: 0, skills: 3 };
  db.githubLogin = "shomrat";
  db.commitments = ["Ship on Friday"];
  db.deliveries = [
    { delivery_id: "d1", kind: "briefing", title: "Jarvis briefing", body: "All quiet.", mode: "ambient", created_at: "2026-12-31T06:17:00.000Z", read_at: null },
    { delivery_id: "d2", kind: "alert", title: "Seen", body: "already read", mode: "ambient", created_at: "2026-12-30T06:17:00.000Z", read_at: "2026-12-30T07:00:00.000Z" },
  ];

  const briefing = await buildJarvisBriefing(db, OWNER);
  assert.equal(briefing.mode, "ambient");
  assert.equal(briefing.enabled, true);
  assert.equal(briefing.memoryCount, 4);
  assert.equal(briefing.activeRoutines, 0);
  assert.equal(briefing.enabledInternalSkills, 3);
  assert.equal(briefing.githubConnected, true);
  assert.deepEqual(briefing.commitments, ["Ship on Friday"]);
  assert.equal(briefing.unreadDeliveries.length, 1, "read deliveries must not be re-surfaced");
  assert.equal(briefing.unreadDeliveries[0].id, "d1");
  assert.match(briefing.summary, /ambient mode/);
  assert.ok(briefing.nextActions.length > 0);
  for (const statement of db.statements) {
    if (/owner_id = \?/.test(statement.sql)) {
      assert.equal(statement.values.includes(OWNER), true, `owner scope missing: ${statement.sql}`);
    }
  }
});

test("jarvis briefing is honest when storage has not been migrated yet", async () => {
  const db = new JarvisD1();
  db.stateRow = null;
  db.failCounts = true; // every count/delivery query throws: tables missing
  const briefing = await buildJarvisBriefing(db, OWNER);
  assert.equal(briefing.mode, "off");
  assert.equal(briefing.enabled, false);
  assert.equal(briefing.memoryCount, null, "a missing table must read as unknown, never as 0");
  assert.equal(briefing.activeRoutines, null);
  assert.equal(briefing.enabledInternalSkills, null);
  assert.equal(briefing.githubConnected, false);
  assert.deepEqual(briefing.unreadDeliveries, []);
  assert.deepEqual(briefing.commitments, []);
  assert.match(briefing.summary, /Jarvis is off/);
  assert.match(briefing.nextActions.join(" "), /Turn Jarvis on/);
});

test("jarvis briefing GET and markRead POST validate method, action and fields", async () => {
  const db = new JarvisD1();
  db.deliveries = [{ delivery_id: "d1", kind: "briefing", title: "t", body: "b", mode: "ambient", created_at: "2026-12-31T06:17:00.000Z", read_at: null }];

  const briefing = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/briefing"), "/api/jarvis/briefing", envWith(db), OWNER);
  assert.equal(briefing?.status, 200);
  const briefingPayload = (await briefing?.json()) as { unreadDeliveries: Array<{ id: string }> };
  assert.equal(briefingPayload.unreadDeliveries.length, 1);

  const marked = await handleJarvisRequest(jsonRequest("/api/jarvis/briefing", { action: "markRead" }), "/api/jarvis/briefing", envWith(db), OWNER);
  assert.equal(marked?.status, 200);
  assert.deepEqual(await marked?.json(), { markedRead: 1 });
  assert.equal(db.deliveries[0].read_at !== null, true);

  assert.equal(
    (await handleJarvisRequest(jsonRequest("/api/jarvis/briefing", { action: "delete" }), "/api/jarvis/briefing", envWith(db), OWNER))?.status,
    400,
  );
  assert.equal(
    (await handleJarvisRequest(jsonRequest("/api/jarvis/briefing", { ownerId: OWNER }), "/api/jarvis/briefing", envWith(db), OWNER))?.status,
    400,
  );
  assert.equal(
    (await handleJarvisRequest(new Request("https://worker.example/api/jarvis/briefing", { method: "PUT" }), "/api/jarvis/briefing", envWith(db), OWNER))?.status,
    405,
  );
});

/* -------------------------------------------------------------- router */

test("selectJarvisRoute maps read-only asks onto real internal skill tools", () => {
  assert.deepEqual(selectJarvisRoute("search the web for badboy release news"), {
    kind: "skill", skillId: "web_information", toolName: "websearch", inputs: { query: "badboy release news" },
  });
  assert.deepEqual(selectJarvisRoute("translate good morning to bangla"), {
    kind: "skill", skillId: "language_translation", toolName: "translate_text",
    inputs: { text: "good morning", target_language: "bn" },
  });
  assert.deepEqual(selectJarvisRoute("list the files"), {
    kind: "skill", skillId: "file_management", toolName: "list_files", inputs: {},
  });
  const classify = selectJarvisRoute("classify this text as spam");
  assert.equal(classify.kind === "skill" && classify.skillId, "content_classification");
  assert.equal(classify.kind === "skill" && classify.toolName, "classify");
  assert.equal(classify.kind === "skill" && (classify.inputs as { text: string }).text, "this text as spam");
});

test("selectJarvisRoute routes state-changing asks to the matching skill tool", () => {
  const pet = selectJarvisRoute("make me a pet pack");
  assert.equal(pet.kind === "skill" && pet.skillId, "pet_pack");
  assert.equal(pet.kind === "skill" && pet.toolName, "pet_generate");

  const image = selectJarvisRoute("generate an image of a cat");
  assert.equal(image.kind === "skill" && image.skillId, "image_video_generation");
  assert.equal(image.kind === "skill" && image.toolName, "generate_image");

  const video = selectJarvisRoute("make a video of the city");
  assert.equal(video.kind === "skill" && video.toolName, "generate_video");

  const write = selectJarvisRoute("write this to a file");
  assert.equal(write.kind === "skill" && write.skillId, "file_management");
  assert.equal(write.kind === "skill" && write.toolName, "write");
});

test("selectJarvisRoute stays silent on ordinary chat and asks for missing input", () => {
  assert.deepEqual(selectJarvisRoute("hello badboy, how are you?"), { kind: "none" });
  assert.deepEqual(selectJarvisRoute("   "), { kind: "none" });
  assert.deepEqual(selectJarvisRoute("আজ কেমন আছে?"), { kind: "none" });

  const translate = selectJarvisRoute("translate");
  assert.equal(translate.kind, "input_required");
  const search = selectJarvisRoute("search");
  assert.equal(search.kind, "input_required");
});

test("the router never routes outside the 12 first-party skills", () => {
  const samples = [
    "search the web for news", "translate this to bangla", "list the files", "classify this",
    "make a pet pack", "generate an image", "make a video", "write to a file",
    "open the browser", "build a mini app", "run a subagent", "create a worktree",
    "reverse engineer this apk", "redesign the ui",
  ];
  const known = new Set([
    "web_information", "language_translation", "file_management", "content_classification",
    "pet_pack", "image_video_generation", "browser_control", "mini_app_development",
    "subagent", "session_worktree", "reverse_engineering", "ui_design",
  ]);
  for (const sample of samples) {
    const route = selectJarvisRoute(sample);
    if (route.kind === "skill") {
      assert.ok(known.has(route.skillId), `unexpected skill for "${sample}": ${route.skillId}`);
    }
  }
});

/* -------------------------------------------------------------- answer */

test("runJarvisAnswer runs a read-only translation immediately", async () => {
  const answer = await runJarvisAnswer("translate good morning to bangla", envWith(undefined), OWNER);
  assert.equal(answer.status, "completed");
  assert.equal(answer.skillId, "language_translation");
  assert.equal(answer.toolName, "translate_text");
  assert.ok(answer.reply.length > 0, "a completed answer must return real output");
  assert.equal(answer.trusted, true, "the built-in dictionary fallback is trusted output");
});

test("runJarvisAnswer refuses side-effecting skills with Owner & user approval text and no writes", async () => {
  const db = new JarvisD1();
  const answer = await runJarvisAnswer("make me a pet pack", envWith(db), OWNER);
  assert.equal(answer.status, "needs_approval");
  assert.equal(answer.skillId, "pet_pack");
  assert.match(answer.reply, /Owner & user approval/);
  assert.equal(
    db.statements.some((statement) => /INSERT|UPDATE|DELETE/.test(statement.sql)),
    false,
    "a refused action must not touch the database",
  );

  const fileAnswer = await runJarvisAnswer("list the files", envWith(db), OWNER);
  assert.equal(fileAnswer.status, "needs_approval", "file_management is an approval-gated skill");
  assert.match(fileAnswer.reply, /Owner & user approval/);
  assert.equal(db.statements.some((statement) => /INSERT|UPDATE|DELETE/.test(statement.sql)), false);
});

test("runJarvisAnswer reports an unconfigured skill with its real reason", async () => {
  const answer = await runJarvisAnswer("generate an image of a cat", envWith(undefined), OWNER);
  assert.equal(answer.status, "unconfigured");
  assert.equal(answer.skillId, "image_video_generation");
  assert.match(answer.reply, /INTERNAL_IMAGE_VIDEO_ENDPOINT/);
});

test("runJarvisAnswer surfaces the honest search-provider error instead of faking results", async () => {
  const answer = await runJarvisAnswer("search the web for badboy release news", envWith(undefined), OWNER);
  assert.equal(answer.status, "error");
  assert.match(answer.reply, /TAVILY_API_KEY|SERPER_API_KEY/);
  assert.ok(!/undefined|\[object Object\]/.test(answer.reply), "the error must be human readable");
});

test("runJarvisAnswer keeps ordinary chat out of the router so normal chat still answers", async () => {
  const db = new JarvisD1();
  const answer = await runJarvisAnswer("hello badboy, how are you?", envWith(db), OWNER);
  assert.equal(answer.status, "no_route");
  assert.equal(answer.reply, "");
  assert.equal(db.statements.length, 0, "an unrouted message must not touch state");
});

test("runJarvisAnswer validates message bounds and missing input", async () => {
  assert.equal((await runJarvisAnswer("   ", envWith(undefined), OWNER)).status, "input_required");
  assert.equal((await runJarvisAnswer("x".repeat(2_500), envWith(undefined), OWNER)).status, "error");
  assert.equal((await runJarvisAnswer("translate", envWith(undefined), OWNER)).status, "input_required");
});

test("runJarvisAnswer stores confirmed commitments in agent_project_memory", async () => {
  const db = new JarvisD1();
  const answer = await runJarvisAnswer("remember the app ships on Friday", envWith(db), OWNER);
  assert.equal(answer.status, "remembered");
  assert.match(answer.reply, /confirmed commitment/);

  const insert = db.statements.find((statement) => /INSERT INTO agent_project_memory/.test(statement.sql));
  assert.ok(insert, "the commitment must be written to project memory");
  assert.match(insert.sql, /'commitment'/, "category must be commitment");
  assert.match(insert.sql, /'jarvis'/, "source must be jarvis");
  assert.match(insert.sql, /confirmed, 1|'private', 1/, "the row must be written with confirmed = 1");
  assert.equal(insert.values.includes("the app ships on Friday"), true);

  const project = db.statements.find((statement) => /INSERT INTO agent_projects/.test(statement.sql));
  assert.ok(project, "the Jarvis memory project must be ensured first");
  assert.equal(project.values.includes("jarvis"), true);
});

test("runJarvisAnswer never claims a commitment was saved without storage", async () => {
  const answer = await runJarvisAnswer("remember the app ships on Friday", envWith(undefined), OWNER);
  assert.equal(answer.status, "error");
  assert.match(answer.reply, /not configured/);
  assert.ok(!/Noted|confirmed commitment|saved that/i.test(answer.reply), "no false success claim");
});

/* ----------------------------------------------------------- scheduled */

test("runJarvisScheduled does nothing without D1", async () => {
  assert.deepEqual(await runJarvisScheduled(envWith(undefined)), {
    ownersScanned: 0, briefingsDelivered: 0, alertsDelivered: 0, expiredDeliveriesRemoved: 0, expiredAlertsRemoved: 0,
  });
});

test("runJarvisScheduled stays silent for off and quiet owners", async () => {
  const db = new JarvisD1();
  db.owners = [
    { owner_id: "owner-off", mode: "off" },
    { owner_id: "owner-quiet", mode: "quiet" },
  ];
  db.memories.push({
    memory_id: "m1",
    owner_id: "owner-off",
    category: "commitment",
    content: "Confirmed deadline",
    confirmed: 1,
    created_at: "2026-12-30T00:00:00.000Z",
    updated_at: "2026-12-30T00:00:00.000Z",
    deadline_at: "2026-12-31T12:00:00.000Z",
    deleted_at: null,
  });
  // Inside the default 08:00 Asia/Kolkata morning window.
  const result = await runJarvisScheduled(envWith(db), new Date("2026-12-31T02:45:00.000Z"));
  assert.equal(result.ownersScanned, 2);
  assert.equal(result.briefingsDelivered, 0);
  assert.equal(result.alertsDelivered, 0);
  assert.equal(db.deliveries.length, 0, "off/quiet owners must never receive a delivery");
  assert.equal(db.pendingAlerts.length, 0, "off/quiet owners must never queue proactive alerts");
});

test("runJarvisScheduled delivers one morning briefing and one pending alert per local day", async () => {
  const db = new JarvisD1();
  db.owners = [{ owner_id: OWNER, mode: "ambient" }];
  // 2026-12-31T02:45Z = 08:15 Asia/Kolkata, inside the default 08:00–08:30 window.
  const now = new Date("2026-12-31T02:45:00.000Z");

  const first = await runJarvisScheduled(envWith(db), now);
  assert.equal(first.briefingsDelivered, 1);
  assert.equal(db.pendingAlerts.filter((row) => row.kind === "briefing").length, 1);
  const expectedBriefingKey = ["briefing", "2026-12-31"].join("-");
  assert.equal(db.pendingAlerts[0].dedupe_key, expectedBriefingKey);

  const second = await runJarvisScheduled(envWith(db), new Date("2026-12-31T03:00:00.000Z"));
  assert.equal(second.briefingsDelivered, 0, "a second run the same local day inserts nothing");
  assert.equal(db.pendingAlerts.filter((row) => row.kind === "briefing").length, 1);
  assert.equal(db.deliveries.filter((row) => row.kind === "briefing").length, 1);

  const outsideWindow = await runJarvisScheduled(envWith(db), new Date("2026-12-31T12:17:00.000Z"));
  assert.equal(outsideWindow.briefingsDelivered, 0, "outside the 30-minute window there is no briefing");

  const nextDay = await runJarvisScheduled(envWith(db), new Date("2027-01-01T02:45:00.000Z"));
  assert.equal(nextDay.briefingsDelivered, 1, "the next local day produces a new briefing");
  assert.equal(db.deliveries.filter((row) => row.kind === "briefing").length, 2);
  assert.equal(db.deliveries.every((row) => row.owner_id === OWNER), true);
});

test("runJarvisScheduled queues one deduplicated skill_job_failed alert per failed terminal job", async () => {
  const db = new JarvisD1();
  db.owners = [{ owner_id: OWNER, mode: "alert" }];
  db.failedJobs = [
    { job_id: "job-1", command: "rm -rf build", exit_code: 1, updated_at: "2026-12-31T05:00:00.000Z" },
    { job_id: "job-2", command: "pnpm build", exit_code: 2, updated_at: "2026-12-31T05:30:00.000Z" },
  ];
  const now = new Date("2026-12-31T02:45:00.000Z");

  const first = await runJarvisScheduled(envWith(db), now);
  assert.equal(first.alertsDelivered, 2);
  assert.equal(first.briefingsDelivered, 1);

  const second = await runJarvisScheduled(envWith(db), now);
  assert.equal(second.alertsDelivered, 0, "an already queued job must not queue twice");

  const alerts = db.pendingAlerts.filter((row) => row.kind === "skill_job_failed");
  assert.equal(alerts.length, 2, "failed jobs belong in jarvis_pending_alerts");
  assert.equal(alerts.some((row) => row.alert_id === "terminal_job-job-1"), true);
  assert.equal(alerts.every((row) => row.owner_id === OWNER), true);
  assert.equal(alerts.every((row) => !row.delivered_at && !row.dismissed_at), true, "cron never delivers implicitly");
  assert.match(String(alerts[0].payload_json), /exited with code/);
  assert.equal(
    db.deliveries.filter((row) => row.kind === "alert").length,
    0,
    "the failed-job alert lives in the pending queue, not the briefing log",
  );

  // The queue id matches the dismiss route-id charset, so the alert is addressable.
  assert.match(String(alerts[0].alert_id), /^[A-Za-z0-9_-]+$/);
  const dismissed = await handleJarvisRequest(
    jsonRequest(`/api/jarvis/alerts/${encodeURIComponent(String(alerts[0].alert_id))}/dismiss`, {}),
    `/api/jarvis/alerts/${encodeURIComponent(String(alerts[0].alert_id))}/dismiss`,
    envWith(db),
    OWNER,
  );
  assert.equal(dismissed?.status, 200);
});

test("runJarvisScheduled prunes deliveries older than the retention window", async () => {
  const db = new JarvisD1();
  db.owners = [];
  const result = await runJarvisScheduled(envWith(db), new Date("2026-12-31T06:17:00.000Z"));
  assert.equal(result.expiredDeliveriesRemoved, 0);
  const statement = db.statements.find((entry) => /DELETE FROM jarvis_deliveries/.test(entry.sql));
  assert.ok(statement, "retention pruning must be issued");
  assert.equal(statement.values[0], "2026-12-01T06:17:00.000Z");
});

/* ------------------------------------------------------------- routing */

test("handleJarvisRequest only answers /api/jarvis paths", async () => {
  assert.equal(await handleJarvisRequest(jsonRequest("/api/other", {}), "/api/other", envWith(new JarvisD1()), OWNER), null);
  // Unknown /api/jarvis paths get an honest 404 from the Jarvis handler itself.
  const unknown = await handleJarvisRequest(jsonRequest("/api/jarvis/nope", {}), "/api/jarvis/nope", envWith(new JarvisD1()), OWNER);
  assert.equal(unknown?.status, 404);
  assert.deepEqual(await unknown?.json(), { code: "NOT_FOUND", error: "Unknown Jarvis endpoint." });
});

test("handleJarvisRequest validates the answer payload", async () => {
  const db = new JarvisD1();
  const get = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/answer"), "/api/jarvis/answer", envWith(db), OWNER);
  assert.equal(get?.status, 405);

  const nonString = await handleJarvisRequest(jsonRequest("/api/jarvis/answer", { message: 42 }), "/api/jarvis/answer", envWith(db), OWNER);
  assert.equal(nonString?.status, 400);

  const extra = await handleJarvisRequest(jsonRequest("/api/jarvis/answer", { message: "hi", ownerId: OWNER }), "/api/jarvis/answer", envWith(db), OWNER);
  assert.equal(extra?.status, 400, "the client must never choose the owner");

  const broken = await handleJarvisRequest(jsonRequest("/api/jarvis/answer", "{broken"), "/api/jarvis/answer", envWith(db), OWNER);
  assert.equal(broken?.status, 400);

  const ok = await handleJarvisRequest(jsonRequest("/api/jarvis/answer", { message: "hello there" }), "/api/jarvis/answer", envWith(db), OWNER);
  assert.equal(ok?.status, 200);
  assert.deepEqual(await ok?.json(), { status: "no_route", reply: "" });
});

/* --------------------------------------------------- alerts & commitments */

test("GET /api/jarvis/alerts/pending delivers pending alerts exactly once", async () => {
  const db = new JarvisD1();
  db.pendingAlerts.push(
    { alert_id: "a1", owner_id: OWNER, kind: "reminder", payload_json: '{"title":"Water plants"}', created_at: "2026-12-31T06:00:00.000Z", delivered_at: null, dismissed_at: null },
    { alert_id: "a2", owner_id: OWNER, kind: "skill_job_failed", payload_json: "{}", created_at: "2026-12-31T07:00:00.000Z", delivered_at: "2026-12-31T07:30:00.000Z", dismissed_at: null },
    { alert_id: "a3", owner_id: "other-owner", kind: "reminder", payload_json: "{}", created_at: "2026-12-31T08:00:00.000Z", delivered_at: null, dismissed_at: null },
  );

  const first = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/alerts/pending"), "/api/jarvis/alerts/pending", envWith(db), OWNER);
  assert.equal(first?.status, 200);
  const firstPayload = (await first?.json()) as { alerts: Array<{ id: string; kind: string; payload: Record<string, unknown> }>; deliveredNow: number };
  assert.equal(firstPayload.alerts.length, 1, "only this owner's undelivered, undismissed alerts");
  assert.equal(firstPayload.alerts[0].id, "a1");
  assert.equal(firstPayload.alerts[0].kind, "reminder");
  assert.equal(firstPayload.alerts[0].payload.title, "Water plants");
  assert.equal(firstPayload.deliveredNow, 1, "a read is the delivery");

  const second = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/alerts/pending"), "/api/jarvis/alerts/pending", envWith(db), OWNER);
  const secondPayload = (await second?.json()) as { alerts: unknown[]; deliveredNow: number };
  assert.equal(secondPayload.alerts.length, 0, "second read is empty until something new arrives");
  assert.equal(secondPayload.deliveredNow, 0);
  assert.equal(db.pendingAlerts.find((row) => row.alert_id === "a3")?.delivered_at, null, "another owner's alert is untouched");
});

test("POST /api/jarvis/alerts/<id>/dismiss validates method, id and ownership", async () => {
  const db = new JarvisD1();
  db.pendingAlerts.push({ alert_id: "a1", owner_id: OWNER, kind: "reminder", payload_json: "{}", created_at: "2026-12-31T06:00:00.000Z", delivered_at: null, dismissed_at: null });
  db.pendingAlerts.push({ alert_id: "a2", owner_id: "other-owner", kind: "reminder", payload_json: "{}", created_at: "2026-12-31T06:00:00.000Z", delivered_at: null, dismissed_at: null });

  const wrongMethod = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/alerts/a1/dismiss"), "/api/jarvis/alerts/a1/dismiss", envWith(db), OWNER);
  assert.equal(wrongMethod?.status, 405);

  const badId = await handleJarvisRequest(jsonRequest("/api/jarvis/alerts/not%20valid!/dismiss", {}), "/api/jarvis/alerts/not%20valid!/dismiss", envWith(db), OWNER);
  assert.equal(badId?.status, 400, "an id that is not a minted UUID never reaches SQL");

  const foreign = await handleJarvisRequest(jsonRequest("/api/jarvis/alerts/a2/dismiss", {}), "/api/jarvis/alerts/a2/dismiss", envWith(db), OWNER);
  assert.equal(foreign?.status, 404, "one owner can never dismiss another owner's alert");

  const ok = await handleJarvisRequest(jsonRequest("/api/jarvis/alerts/a1/dismiss", {}), "/api/jarvis/alerts/a1/dismiss", envWith(db), OWNER);
  assert.equal(ok?.status, 200);
  assert.deepEqual(await ok?.json(), { id: "a1", dismissed: true });
  assert.ok(db.pendingAlerts.find((row) => row.alert_id === "a1")?.dismissed_at, "dismissed_at must be stamped");

  const again = await handleJarvisRequest(jsonRequest("/api/jarvis/alerts/a1/dismiss", {}), "/api/jarvis/alerts/a1/dismiss", envWith(db), OWNER);
  assert.equal(again?.status, 404, "already dismissed is reported honestly as not found");
});

test("commitments POST creates a confirmed row and GET lists only confirmed non-deleted ones", async () => {
  const db = new JarvisD1();
  const created = await handleJarvisRequest(jsonRequest("/api/jarvis/commitments", { content: "Ship the release build" }), "/api/jarvis/commitments", envWith(db), OWNER);
  assert.equal(created?.status, 201);
  const createdPayload = (await created?.json()) as { commitment: { id: string; content: string } };
  assert.equal(createdPayload.commitment.content, "Ship the release build");
  assert.equal(db.memories.length, 1, "one row was inserted");
  assert.equal(db.memories[0].confirmed, 1, "commitments are stored confirmed");
  assert.equal(db.memories[0].deleted_at, null);

  const empty = await handleJarvisRequest(jsonRequest("/api/jarvis/commitments", { content: "   " }), "/api/jarvis/commitments", envWith(db), OWNER);
  assert.equal(empty?.status, 400);
  const extra = await handleJarvisRequest(jsonRequest("/api/jarvis/commitments", { content: "x", ownerId: OWNER }), "/api/jarvis/commitments", envWith(db), OWNER);
  assert.equal(extra?.status, 400, "the client must never choose the owner");

  const listed = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/commitments"), "/api/jarvis/commitments", envWith(db), OWNER);
  assert.equal(listed?.status, 200);
  const listPayload = (await listed?.json()) as { commitments: Array<{ id: string; content: string }> };
  assert.equal(listPayload.commitments.length, 1);
  assert.equal(listPayload.commitments[0].content, "Ship the release build");

  const wrongMethod = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/commitments", { method: "DELETE" }), "/api/jarvis/commitments", envWith(db), OWNER);
  assert.equal(wrongMethod?.status, 405);
});

test("PATCH /api/jarvis/commitments/<id> supersedes the old row and DELETE soft-deletes", async () => {
  const db = new JarvisD1();
  db.memories.push(
    { memory_id: "m1", owner_id: OWNER, category: "commitment", content: "Old text", source: "jarvis", confirmed: 1, created_at: "2026-12-31T06:00:00.000Z", updated_at: "2026-12-31T06:00:00.000Z", deleted_at: null },
    { memory_id: "m2", owner_id: "other-owner", category: "commitment", content: "Foreign", source: "jarvis", confirmed: 1, created_at: "2026-12-31T06:00:00.000Z", updated_at: "2026-12-31T06:00:00.000Z", deleted_at: null },
    { memory_id: "m3", owner_id: OWNER, category: "note", content: "Not a commitment", source: "user", confirmed: 0, created_at: "2026-12-31T06:00:00.000Z", updated_at: "2026-12-31T06:00:00.000Z", deleted_at: null },
  );

  const foreign = await handleJarvisRequest(jsonRequest("/api/jarvis/commitments/m2", { content: "hack" }, "PATCH"), "/api/jarvis/commitments/m2", envWith(db), OWNER);
  assert.equal(foreign?.status, 404, "another owner's memory can never be edited");

  const notCommitment = await handleJarvisRequest(jsonRequest("/api/jarvis/commitments/m3", { content: "hack" }, "PATCH"), "/api/jarvis/commitments/m3", envWith(db), OWNER);
  assert.equal(notCommitment?.status, 404, "non-commitment memory is never superseded through Jarvis");

  const corrected = await handleJarvisRequest(jsonRequest("/api/jarvis/commitments/m1", { content: "Corrected text" }, "PATCH"), "/api/jarvis/commitments/m1", envWith(db), OWNER);
  assert.equal(corrected?.status, 200);
  const correctedPayload = (await corrected?.json()) as { commitment: { id: string; content: string }; supersededId: string };
  assert.equal(correctedPayload.supersededId, "m1");
  assert.equal(correctedPayload.commitment.content, "Corrected text");
  assert.notEqual(correctedPayload.commitment.id, "m1", "a new confirmed row carries the correction");
  const oldRow = db.memories.find((row) => row.memory_id === "m1");
  assert.ok(oldRow?.deleted_at, "the superseded row is soft-deleted, never hard-deleted");

  const badPatch = await handleJarvisRequest(jsonRequest("/api/jarvis/commitments/m1", { content: "" }, "PATCH"), "/api/jarvis/commitments/m1", envWith(db), OWNER);
  assert.equal(badPatch?.status, 400);

  const deleted = await handleJarvisRequest(jsonRequest("/api/jarvis/commitments/m1", {}, "DELETE"), "/api/jarvis/commitments/m1", envWith(db), OWNER);
  // m1 is already superseded (deleted_at set) -> honest 404
  assert.equal(deleted?.status, 404);

  const fresh = db.memories.find((row) => row.content === "Corrected text");
  assert.ok(fresh, "the corrected row exists");
  const removed = await handleJarvisRequest(jsonRequest(`/api/jarvis/commitments/${fresh!.memory_id}`, {}, "DELETE"), `/api/jarvis/commitments/${fresh!.memory_id}`, envWith(db), OWNER);
  assert.equal(removed?.status, 200);
  assert.deepEqual(await removed?.json(), { id: fresh!.memory_id, deleted: true });
  assert.ok(db.memories.find((row) => row.memory_id === fresh!.memory_id)?.deleted_at, "DELETE is a soft delete");
  assert.equal(db.memories.some((row) => row.memory_id === fresh!.memory_id && row.content === undefined), false, "no row is ever hard-deleted");
});

test("POST /api/jarvis/reminders creates a pending reminder alert with validation", async () => {
  const db = new JarvisD1();
  const created = await handleJarvisRequest(jsonRequest("/api/jarvis/reminders", { message: "Call the sponsor back", title: "Sponsor" }), "/api/jarvis/reminders", envWith(db), OWNER);
  assert.equal(created?.status, 201);
  const payload = (await created?.json()) as { alert: { id: string; kind: string; payload: Record<string, unknown> } };
  assert.equal(payload.alert.kind, "reminder");
  assert.equal(payload.alert.payload.title, "Sponsor");
  assert.equal(payload.alert.payload.message, "Call the sponsor back");
  const stored = db.pendingAlerts.find((row) => row.alert_id === payload.alert.id);
  assert.equal(stored?.owner_id, OWNER, "the owner comes from the token, never the body");
  assert.equal(stored?.delivered_at, null, "a reminder is pending until read");

  const noMessage = await handleJarvisRequest(jsonRequest("/api/jarvis/reminders", { title: "x" }), "/api/jarvis/reminders", envWith(db), OWNER);
  assert.equal(noMessage?.status, 400);
  const extra = await handleJarvisRequest(jsonRequest("/api/jarvis/reminders", { message: "hi", ownerId: OWNER }), "/api/jarvis/reminders", envWith(db), OWNER);
  assert.equal(extra?.status, 400, "the client must never choose the owner");
  const wrongMethod = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/reminders"), "/api/jarvis/reminders", envWith(db), OWNER);
  assert.equal(wrongMethod?.status, 405);
});

test("briefing counts pending alerts and lists only structured future deadlines", async () => {
  const db = new JarvisD1();
  db.stateRow = { mode: "ambient", updated_at: "2026-12-31T06:00:00.000Z" };
  db.pendingAlerts.push(
    { alert_id: "d1", owner_id: OWNER, kind: "deadline_soon", payload_json: '{"title":"Sponsor reply due","at":"2027-01-03T10:00:00.000Z"}', created_at: "2026-12-31T06:00:00.000Z", delivered_at: null, dismissed_at: null },
    { alert_id: "d2", owner_id: OWNER, kind: "deadline_soon", payload_json: '{"title":"No timestamp here"}', created_at: "2026-12-31T06:00:00.000Z", delivered_at: null, dismissed_at: null },
    { alert_id: "d3", owner_id: OWNER, kind: "deadline_soon", payload_json: '{"title":"Yesterday","at":"2026-12-01T10:00:00.000Z"}', created_at: "2026-12-31T06:00:00.000Z", delivered_at: null, dismissed_at: null },
    { alert_id: "r1", owner_id: OWNER, kind: "reminder", payload_json: "{}", created_at: "2026-12-31T06:00:00.000Z", delivered_at: null, dismissed_at: null },
    { alert_id: "x1", owner_id: "other-owner", kind: "deadline_soon", payload_json: '{"title":"Other","at":"2027-01-05T10:00:00.000Z"}', created_at: "2026-12-31T06:00:00.000Z", delivered_at: null, dismissed_at: null },
  );

  const briefing = await buildJarvisBriefing(db, OWNER, new Date("2026-12-31T06:17:00.000Z"));
  assert.equal(briefing.pendingAlerts, 4, "undelivered undismissed alerts for this owner only");
  assert.equal(briefing.upcomingDeadlines.length, 1, "only structured, parseable, future deadlines");
  assert.equal(briefing.upcomingDeadlines[0].title, "Sponsor reply due");
  assert.equal(briefing.upcomingDeadlines[0].at, "2027-01-03T10:00:00.000Z");
  assert.match(briefing.deadlineSource, /jarvis_pending_alerts/, "the briefing states where deadlines come from");
  assert.ok(
    briefing.nextActions.some((action) => /1 upcoming deadline from structured alert data/i.test(action)),
    "the action line points at the structured source",
  );
  assert.match(briefing.summary, /4 pending proactive alerts/);
});

test("briefing never invents deadlines when no structured alert data exists", async () => {
  const db = new JarvisD1();
  db.commitments.push("Ship on Friday"); // free text mentioning a day: must NOT become a deadline
  const briefing = await buildJarvisBriefing(db, OWNER, new Date("2026-12-31T06:17:00.000Z"));
  assert.equal(briefing.upcomingDeadlines.length, 0, "memory text is never parsed for dates");
  assert.equal(briefing.pendingAlerts, 0);
  assert.ok(briefing.nextActions.some((action) => /No structured deadlines recorded/i.test(action)));
});

/* ------------------------------------------- scheduled alerts (Phase 2) */

test("a scheduled reminder stays queued until its time, then delivers exactly once", async () => {
  const db = new JarvisD1();
  const at = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const created = await handleJarvisRequest(
    jsonRequest("/api/jarvis/reminders", { message: "Call the sponsor", at }),
    "/api/jarvis/reminders",
    envWith(db),
    OWNER,
  );
  assert.equal(created?.status, 201);
  const createdPayload = (await created?.json()) as { alert: { notBefore: string | null; payload: Record<string, unknown> } };
  assert.equal(createdPayload.alert.notBefore, at, "the schedule is stored, not dropped");
  assert.equal(createdPayload.alert.payload.at, at);

  const early = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/alerts/pending"), "/api/jarvis/alerts/pending", envWith(db), OWNER);
  const earlyPayload = (await early?.json()) as { alerts: unknown[]; deliveredNow: number; scheduled: number };
  assert.deepEqual(earlyPayload.alerts, [], "a future reminder is not delivered early");
  assert.equal(earlyPayload.deliveredNow, 0, "and it is not silently stamped as delivered");
  assert.equal(earlyPayload.scheduled, 1);
  assert.equal(db.pendingAlerts[0].delivered_at, null, "the row stays undelivered until due");

  // Time passes: the same row now delivers, once.
  db.pendingAlerts[0].not_before = new Date(Date.now() - 1000).toISOString();
  const due = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/alerts/pending"), "/api/jarvis/alerts/pending", envWith(db), OWNER);
  const duePayload = (await due?.json()) as { alerts: Array<{ kind: string }>; deliveredNow: number; scheduled: number };
  assert.equal(duePayload.alerts.length, 1);
  assert.equal(duePayload.alerts[0].kind, "reminder");
  assert.equal(duePayload.scheduled, 0);
});

test("an immediate reminder still delivers on the next pending read", async () => {
  const db = new JarvisD1();
  const created = await handleJarvisRequest(jsonRequest("/api/jarvis/reminders", { message: "Now please" }), "/api/jarvis/reminders", envWith(db), OWNER);
  assert.equal(created?.status, 201);
  const createdPayload = (await created?.json()) as { alert: { notBefore: string | null } };
  assert.equal(createdPayload.alert.notBefore, null);

  const pending = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/alerts/pending"), "/api/jarvis/alerts/pending", envWith(db), OWNER);
  const payload = (await pending?.json()) as { alerts: unknown[]; deliveredNow: number };
  assert.equal(payload.alerts.length, 1);
  assert.equal(payload.deliveredNow, 1);
});

test("a reminder with an unparseable at is rejected, not silently made immediate", async () => {
  const db = new JarvisD1();
  const res = await handleJarvisRequest(jsonRequest("/api/jarvis/reminders", { message: "Someday", at: "next tuesday-ish" }), "/api/jarvis/reminders", envWith(db), OWNER);
  assert.equal(res?.status, 400);
  assert.equal(db.pendingAlerts.length, 0, "nothing was queued from a bad schedule");
});

test("POST /api/jarvis/alerts produces the deadline_soon alert the briefing reads", async () => {
  const db = new JarvisD1();
  const at = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const created = await handleJarvisRequest(
    jsonRequest("/api/jarvis/alerts", { kind: "deadline_soon", title: "Sponsor reply due", at }),
    "/api/jarvis/alerts",
    envWith(db),
    OWNER,
  );
  assert.equal(created?.status, 201);
  const createdPayload = (await created?.json()) as { alert: { kind: string; payload: Record<string, unknown>; notBefore: string | null } };
  assert.equal(createdPayload.alert.kind, "deadline_soon");
  assert.equal(createdPayload.alert.payload.at, at, "the structured deadline timestamp is stored exactly");
  assert.ok(createdPayload.alert.notBefore && createdPayload.alert.notBefore < at, "delivery is scheduled before the deadline itself");

  const briefing = await buildJarvisBriefing(db, OWNER);
  assert.equal(briefing.upcomingDeadlines.length, 1, "the briefing deadline list is no longer permanently empty");
  assert.equal(briefing.upcomingDeadlines[0].title, "Sponsor reply due");
  assert.equal(briefing.upcomingDeadlines[0].at, at);

  const pending = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/alerts/pending"), "/api/jarvis/alerts/pending", envWith(db), OWNER);
  const pendingPayload = (await pending?.json()) as { alerts: unknown[]; scheduled: number };
  assert.deepEqual(pendingPayload.alerts, [], "not delivered three days early");
  assert.equal(pendingPayload.scheduled, 1);
});

test("deadline alerts require a future at; sponsor alerts are explicit Owner & user follow-ups", async () => {
  const db = new JarvisD1();
  const past = new Date(Date.now() - 1000).toISOString();
  const pastDeadline = await handleJarvisRequest(
    jsonRequest("/api/jarvis/alerts", { kind: "deadline_soon", title: "Too late", at: past }),
    "/api/jarvis/alerts",
    envWith(db),
    OWNER,
  );
  assert.equal(pastDeadline?.status, 400, "a deadline in the past is refused instead of stored as fake news");
  const noAt = await handleJarvisRequest(jsonRequest("/api/jarvis/alerts", { kind: "deadline_soon", title: "No date" }), "/api/jarvis/alerts", envWith(db), OWNER);
  assert.equal(noAt?.status, 400);
  const badKind = await handleJarvisRequest(jsonRequest("/api/jarvis/alerts", { kind: "reminder", message: "x" }), "/api/jarvis/alerts", envWith(db), OWNER);
  assert.equal(badKind?.status, 400, "reminders keep their own endpoint; manual creation is deadline/sponsor only");
  assert.equal(db.pendingAlerts.length, 0);

  const sponsor = await handleJarvisRequest(
    jsonRequest("/api/jarvis/alerts", { kind: "sponsor_reply_pending", message: "Chase the sponsor invoice reply" }),
    "/api/jarvis/alerts",
    envWith(db),
    OWNER,
  );
  assert.equal(sponsor?.status, 201);
  const sponsorPayload = (await sponsor?.json()) as { alert: { kind: string; payload: Record<string, unknown> } };
  assert.equal(sponsorPayload.alert.kind, "sponsor_reply_pending");
  assert.equal(sponsorPayload.alert.payload.message, "Chase the sponsor invoice reply");

  const pending = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/alerts/pending"), "/api/jarvis/alerts/pending", envWith(db), OWNER);
  const pendingPayload = (await pending?.json()) as { alerts: Array<{ kind: string }> };
  assert.equal(pendingPayload.alerts.length, 1);
  assert.equal(pendingPayload.alerts[0].kind, "sponsor_reply_pending");
});

/* --------------------------------------------------------- routines */

test("routines can be created, listed, patched and deleted by their owner only", async () => {
  const db = new JarvisD1();
  const created = await handleJarvisRequest(
    jsonRequest("/api/jarvis/routines", { name: "Morning briefing", schedule: "daily 09:00" }),
    "/api/jarvis/routines",
    envWith(db),
    OWNER,
  );
  assert.equal(created?.status, 201);
  const createdPayload = (await created?.json()) as { routine: { id: string; kind: string; schedule: string | null; active: boolean } };
  assert.equal(createdPayload.routine.kind, "briefing", "kind defaults to briefing");
  assert.equal(createdPayload.routine.schedule, "daily 09:00");
  assert.equal(createdPayload.routine.active, true);
  const routineId = createdPayload.routine.id;

  const list = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/routines"), "/api/jarvis/routines", envWith(db), OWNER);
  const listPayload = (await list?.json()) as { routines: unknown[] };
  assert.equal(listPayload.routines.length, 1);

  const pathed = await handleJarvisRequest(
    jsonRequest(`/api/jarvis/routines/${routineId}`, { active: false, schedule: null }, "PATCH"),
    `/api/jarvis/routines/${routineId}`,
    envWith(db),
    OWNER,
  );
  const patchedPayload = (await pathed?.json()) as { routine: { active: boolean; schedule: string | null } };
  assert.equal(patchedPayload.routine.active, false);
  assert.equal(patchedPayload.routine.schedule, null, "schedule can be explicitly cleared");

  // Another owner sees nothing and can neither patch nor delete the row.
  const otherList = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/routines"), "/api/jarvis/routines", envWith(db), "other-owner");
  assert.deepEqual(((await otherList?.json()) as { routines: unknown[] }).routines, []);
  const otherPatch = await handleJarvisRequest(
    jsonRequest(`/api/jarvis/routines/${routineId}`, { active: true }, "PATCH"),
    `/api/jarvis/routines/${routineId}`,
    envWith(db),
    "other-owner",
  );
  assert.equal(otherPatch?.status, 404);
  const otherDelete = await handleJarvisRequest(
    new Request(`https://worker.example/api/jarvis/routines/${routineId}`, { method: "DELETE" }),
    `/api/jarvis/routines/${routineId}`,
    envWith(db),
    "other-owner",
  );
  assert.equal(otherDelete?.status, 404);
  assert.equal(db.routines.length, 1, "the owner's row survives other-owner attempts");

  const deleted = await handleJarvisRequest(
    new Request(`https://worker.example/api/jarvis/routines/${routineId}`, { method: "DELETE" }),
    `/api/jarvis/routines/${routineId}`,
    envWith(db),
    OWNER,
  );
  assert.equal(deleted?.status, 200);
  assert.equal(db.routines.length, 0);
  const deletedAgain = await handleJarvisRequest(
    new Request(`https://worker.example/api/jarvis/routines/${routineId}`, { method: "DELETE" }),
    `/api/jarvis/routines/${routineId}`,
    envWith(db),
    OWNER,
  );
  assert.equal(deletedAgain?.status, 404);
});

test("routine writes validate kind, name and patch shape", async () => {
  const db = new JarvisD1();
  const badKind = await handleJarvisRequest(jsonRequest("/api/jarvis/routines", { name: "X", kind: "chaos" }), "/api/jarvis/routines", envWith(db), OWNER);
  assert.equal(badKind?.status, 400);
  const emptyName = await handleJarvisRequest(jsonRequest("/api/jarvis/routines", { name: "   " }), "/api/jarvis/routines", envWith(db), OWNER);
  assert.equal(emptyName?.status, 400);
  const created = await handleJarvisRequest(jsonRequest("/api/jarvis/routines", { name: "Alert me" }), "/api/jarvis/routines", envWith(db), OWNER);
  const id = ((await created?.json()) as { routine: { id: string } }).routine.id;
  const emptyPatch = await handleJarvisRequest(jsonRequest(`/api/jarvis/routines/${id}`, {}, "PATCH"), `/api/jarvis/routines/${id}`, envWith(db), OWNER);
  assert.equal(emptyPatch?.status, 400, "an empty patch is refused instead of pretending to save");
  const badActive = await handleJarvisRequest(jsonRequest(`/api/jarvis/routines/${id}`, { active: "yes" }, "PATCH"), `/api/jarvis/routines/${id}`, envWith(db), OWNER);
  assert.equal(badActive?.status, 400);
  assert.equal(db.routines.length, 1);
  assert.equal(db.routines[0].active, 1, "invalid patches never mutated the row");
});

/* ------------------------------------------- commitments search/page */

test("commitments list supports substring search and limit/offset paging", async () => {
  const db = new JarvisD1();
  for (const content of ["Ship the app on Friday", "Review the sponsor contract", "Ship the fix on Monday"]) {
    const res = await handleJarvisRequest(jsonRequest("/api/jarvis/commitments", { content }), "/api/jarvis/commitments", envWith(db), OWNER);
    assert.equal(res?.status, 201);
  }

  const search = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/commitments?q=ship"), "/api/jarvis/commitments", envWith(db), OWNER);
  const searchPayload = (await search?.json()) as { commitments: Array<{ content: string }> };
  assert.equal(searchPayload.commitments.length, 2, "search matches content case-insensitively");
  assert.ok(searchPayload.commitments.every((entry) => entry.content.toLowerCase().includes("ship")));

  const firstPage = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/commitments?limit=1&offset=0"), "/api/jarvis/commitments", envWith(db), OWNER);
  const secondPage = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/commitments?limit=1&offset=1"), "/api/jarvis/commitments", envWith(db), OWNER);
  const firstPayload = (await firstPage?.json()) as { commitments: Array<{ content: string }> };
  const secondPayload = (await secondPage?.json()) as { commitments: Array<{ content: string }> };
  assert.equal(firstPayload.commitments.length, 1);
  assert.equal(secondPayload.commitments.length, 1);
  assert.notEqual(firstPayload.commitments[0].content, secondPayload.commitments[0].content, "offset moves to a different row");
  assert.ok(
    [firstPayload.commitments[0].content, secondPayload.commitments[0].content].every((content) =>
      ["Ship the app on Friday", "Review the sponsor contract", "Ship the fix on Monday"].includes(content),
    ),
  );

  const badLimit = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/commitments?limit=0"), "/api/jarvis/commitments", envWith(db), OWNER);
  assert.equal(badLimit?.status, 400);
  const badOffset = await handleJarvisRequest(new Request("https://worker.example/api/jarvis/commitments?offset=-1"), "/api/jarvis/commitments", envWith(db), OWNER);
  assert.equal(badOffset?.status, 400);

  const percent = await handleJarvisRequest(new Request(`https://worker.example/api/jarvis/commitments?q=${encodeURIComponent("%_")}`), "/api/jarvis/commitments", envWith(db), OWNER);
  const percentPayload = (await percent?.json()) as { commitments: unknown[] };
  assert.deepEqual(percentPayload.commitments, [], "LIKE wildcards in the query are escaped, not patterns");
});

/* ------------------------------------------------------- cron prune */

test("the scheduled run prunes delivered/dismissed alerts past retention, never undelivered ones", async () => {
  const db = new JarvisD1();
  const base = { owner_id: OWNER, payload_json: "{}", created_at: "2026-12-01T00:00:00.000Z", not_before: null };
  db.pendingAlerts.push(
    { ...base, alert_id: "old-delivered", kind: "reminder", delivered_at: "2026-12-15T00:00:00.000Z", dismissed_at: null },
    { ...base, alert_id: "old-dismissed", kind: "reminder", delivered_at: "2026-12-10T00:00:00.000Z", dismissed_at: "2026-12-20T00:00:00.000Z" },
    { ...base, alert_id: "recent-delivered", kind: "reminder", delivered_at: "2027-01-20T00:00:00.000Z", dismissed_at: null },
    { ...base, alert_id: "undelivered-old", kind: "reminder", delivered_at: null, dismissed_at: null },
    { ...base, alert_id: "scheduled-future", kind: "deadline_soon", delivered_at: null, dismissed_at: null, not_before: "2027-03-01T00:00:00.000Z" },
  );

  const result = await runJarvisScheduled(envWith(db), new Date("2027-01-31T00:00:00.000Z"));
  assert.equal(result.expiredAlertsRemoved, 2, "only delivered/dismissed rows past the 30-day window are pruned");
  assert.deepEqual(
    db.pendingAlerts.map((row) => row.alert_id).sort(),
    ["recent-delivered", "scheduled-future", "undelivered-old"],
    "undelivered and merely scheduled alerts are never pruned",
  );
});

/* ------------------------------------------- phase 2 wiring and dedupe */

test("insertPendingAlert deduplicates by dedupeKey and falls back when the column is missing", async () => {
  const db = new JarvisD1();
  const now = new Date("2027-01-01T10:00:00.000Z");
  const first = await insertPendingAlert(
    db,
    OWNER,
    "briefing",
    { title: "Morning" },
    now,
    { dedupeKey: "briefing-2027-01-01" },
  );
  assert.ok(first, "the first insert returns the real alert");
  assert.equal(db.pendingAlerts.length, 1);
  assert.equal(db.pendingAlerts[0].dedupe_key, ["briefing", "2027-01-01"].join("-"));

  const second = await insertPendingAlert(
    db,
    OWNER,
    "briefing",
    { title: "Morning" },
    now,
    { dedupeKey: "briefing-2027-01-01" },
  );
  assert.equal(second, null, "a duplicate key returns null, never a fake alert object");
  assert.equal(db.pendingAlerts.length, 1, "same dedupeKey twice produces one row");

  const preMigration = new JarvisD1();
  preMigration.failDedupeKey = true;
  const saved = await insertPendingAlert(
    preMigration,
    OWNER,
    "reminder",
    { message: "Keep me honest" },
    now,
    { dedupeKey: "briefing-2027-01-01" },
  );
  assert.ok(saved, "a missing dedupe_key column falls back to the old insert instead of losing the alert");
  assert.equal(preMigration.pendingAlerts.length, 1);
  assert.match(preMigration.lastSql, /INSERT INTO jarvis_pending_alerts \(alert_id, owner_id, kind, payload_json, created_at, not_before\)/);
});

test("alert create routes never return a fake alert when the insert affects no row", async () => {
  const db = new JarvisD1();
  db.forceInsertNoChange = true;
  const reminder = await handleJarvisRequest(
    jsonRequest("/api/jarvis/reminders", { message: "Call the sponsor" }),
    "/api/jarvis/reminders",
    envWith(db),
    OWNER,
  );
  assert.equal(reminder?.status, 500);
  assert.equal(((await reminder?.json()) as { code: string }).code, "ALERT_CREATE_FAILED");

  const at = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const deadline = await handleJarvisRequest(
    jsonRequest("/api/jarvis/alerts", { kind: "deadline_soon", title: "Due", at }),
    "/api/jarvis/alerts",
    envWith(db),
    OWNER,
  );
  assert.equal(deadline?.status, 500);
  assert.equal(((await deadline?.json()) as { code: string }).code, "ALERT_CREATE_FAILED");
  assert.equal(db.pendingAlerts.length, 0);
});

test("queueDeadlineSoonAlerts uses structured deadline_at only, never dates in free-text memory", async () => {
  const db = new JarvisD1();
  db.owners = [{ owner_id: OWNER, mode: "ambient" }];
  const now = new Date("2027-01-01T10:00:00.000Z");
  const soon = new Date("2027-01-02T09:00:00.000Z").toISOString();
  db.memories.push(
    {
      memory_id: "free-text",
      owner_id: OWNER,
      category: "commitment",
      content: "Ship the app on 2027-01-02 at 9am (written in a sentence, no deadline_at)",
      confirmed: 1,
      created_at: "2027-01-01T00:00:00.000Z",
      updated_at: "2027-01-01T00:00:00.000Z",
      deadline_at: null,
      deleted_at: null,
    },
    {
      memory_id: "structured",
      owner_id: OWNER,
      category: "commitment",
      content: "Sponsor contract reply",
      confirmed: 1,
      created_at: "2027-01-01T00:00:00.000Z",
      updated_at: "2027-01-01T00:00:00.000Z",
      deadline_at: soon,
      deleted_at: null,
    },
    {
      memory_id: "foreign",
      owner_id: "other-owner",
      category: "commitment",
      content: "Other owner deadline",
      confirmed: 1,
      created_at: "2027-01-01T00:00:00.000Z",
      updated_at: "2027-01-01T00:00:00.000Z",
      deadline_at: soon,
      deleted_at: null,
    },
  );

  await runJarvisScheduled(envWith(db), now);
  await runJarvisScheduled(envWith(db), now);
  const deadlineAlerts = db.pendingAlerts.filter((row) => row.kind === "deadline_soon");
  assert.equal(deadlineAlerts.length, 1, "only the confirmed structured deadline queues one alert");
  assert.equal(deadlineAlerts[0].owner_id, OWNER);
  assert.equal(deadlineAlerts[0].dedupe_key, `deadline_soon:structured:${soon.slice(0, 13)}`);
  assert.equal(JSON.parse(String(deadlineAlerts[0].payload_json)).memoryId, "structured");
});

test("runJarvisScheduled reads active routine config_json for its local briefing window", async () => {
  const db = new JarvisD1();
  db.owners = [{ owner_id: OWNER, mode: "ambient" }];
  db.routines.push({
    routine_id: "r1",
    owner_id: OWNER,
    name: "Morning briefing",
    kind: "briefing",
    schedule: "12:00",
    active: 1,
    config_json: JSON.stringify({ hour: 12, minute: 0, timezone: "UTC", deadlineHours: 24 }),
    created_at: "2027-01-01T00:00:00.000Z",
    updated_at: "2027-01-01T00:00:00.000Z",
  });

  const outside = await runJarvisScheduled(envWith(db), new Date("2027-01-01T02:45:00.000Z"));
  assert.equal(outside.briefingsDelivered, 0, "08:15 IST is outside the configured 12:00 UTC window");
  const inside = await runJarvisScheduled(envWith(db), new Date("2027-01-01T12:10:00.000Z"));
  assert.equal(inside.briefingsDelivered, 1);
  assert.equal(db.pendingAlerts[0].dedupe_key, ["briefing", "2027-01-01"].join("-"));
});

test("buildJarvisChatContextBlock is absent for off/quiet and present otherwise", async () => {
  const db = new JarvisD1();
  db.stateRow = { mode: "off", updated_at: "2027-01-01T00:00:00.000Z" };
  assert.equal(await buildJarvisChatContextBlock(db, OWNER), null, "off adds no system message");

  db.stateRow = { mode: "quiet", updated_at: "2027-01-01T00:00:00.000Z" };
  assert.equal(await buildJarvisChatContextBlock(db, OWNER), null, "quiet adds no system message");

  db.stateRow = { mode: "ambient", updated_at: "2027-01-01T00:00:00.000Z" };
  const context = await buildJarvisChatContextBlock(db, OWNER);
  assert.ok(context, "an active mode returns the real Jarvis context string");
  assert.match(context, /\[Jarvis context\]/);
  assert.match(context, /Mode: ambient/);
});

test("POST /api/jarvis/push-token validates length, upserts owner-scoped tokens and reports missing storage", async () => {
  const db = new JarvisD1();
  const bad = await handleJarvisRequest(
    jsonRequest("/api/jarvis/push-token", { token: "", platform: "android" }),
    "/api/jarvis/push-token",
    envWith(db),
    OWNER,
  );
  assert.equal(bad?.status, 400);
  assert.equal(db.pushTokens.length, 0);

  const tooLong = await handleJarvisRequest(
    jsonRequest("/api/jarvis/push-token", { token: "x".repeat(513), platform: "android" }),
    "/api/jarvis/push-token",
    envWith(db),
    OWNER,
  );
  assert.equal(tooLong?.status, 400);

  const ok = await handleJarvisRequest(
    jsonRequest("/api/jarvis/push-token", { token: "ExponentPushToken[owner-1]", platform: "android" }),
    "/api/jarvis/push-token",
    envWith(db),
    OWNER,
  );
  assert.equal(ok?.status, 200);
  assert.deepEqual(await ok?.json(), { registered: true });
  assert.equal(db.pushTokens.length, 1);
  assert.equal(db.pushTokens[0].owner_id, OWNER);
  assert.equal(db.pushTokens[0].token, "ExponentPushToken[owner-1]");

  const missingTable = new JarvisD1();
  missingTable.failPushTokens = true;
  const unavailable = await handleJarvisRequest(
    jsonRequest("/api/jarvis/push-token", { token: "ExponentPushToken[owner-1]", platform: "android" }),
    "/api/jarvis/push-token",
    envWith(missingTable),
    OWNER,
  );
  assert.equal(unavailable?.status, 503);
  assert.equal(((await unavailable?.json()) as { code: string }).code, "PUSH_TOKEN_STORAGE_UNAVAILABLE");
});

test("commitments accept an optional ISO deadlineAt and fall back when deadline_at is missing", async () => {
  const db = new JarvisD1();
  const deadline = "2027-01-05T09:00:00.000Z";
  const created = await handleJarvisRequest(
    jsonRequest("/api/jarvis/commitments", { content: "Send the contract", deadlineAt: deadline }),
    "/api/jarvis/commitments",
    envWith(db),
    OWNER,
  );
  assert.equal(created?.status, 201);
  const payload = (await created?.json()) as { commitment: { deadlineAt: string } };
  assert.equal(payload.commitment.deadlineAt, deadline);
  assert.equal(db.memories[0].deadline_at, deadline);

  const invalid = await handleJarvisRequest(
    jsonRequest("/api/jarvis/commitments", { content: "Send the contract", deadlineAt: "next Friday-ish" }),
    "/api/jarvis/commitments",
    envWith(db),
    OWNER,
  );
  assert.equal(invalid?.status, 400);
  assert.equal(db.memories.length, 1, "an invalid deadline refuses the whole request");

  const preMigration = new JarvisD1();
  preMigration.failDeadlineAtInsert = true;
  const fallback = await handleJarvisRequest(
    jsonRequest("/api/jarvis/commitments", { content: "Keep the commitment", deadlineAt: deadline }),
    "/api/jarvis/commitments",
    envWith(preMigration),
    OWNER,
  );
  assert.equal(fallback?.status, 201, "a missing deadline_at column must not lose the commitment");
  assert.equal(preMigration.memories.length, 1);
  assert.equal(preMigration.memories[0].content, "Keep the commitment");
});

/* --------------------------------------- Phase 2 helper coverage (CI LCOV) */

test("Phase 2 push-token helpers upsert owner-scoped rows and stay honest without storage", async () => {
  const db = new JarvisD1();
  await upsertPushToken(db, OWNER, "ExponentPushToken[owner-1]", "android");
  await upsertPushToken(db, OWNER, "ExponentPushToken[owner-1]", "ios");
  await upsertPushToken(db, "other-owner", "ExponentPushToken[owner-2]", "android");
  assert.equal(db.pushTokens.length, 2);
  assert.equal(db.pushTokens.find((row) => row.token === "ExponentPushToken[owner-1]")?.platform, "ios");
  assert.deepEqual(
    (await listPushTokens(db, OWNER)).map((row) => ({ token: row.token, platform: row.platform })),
    [{ token: "ExponentPushToken[owner-1]", platform: "ios" }],
  );

  const unavailable = new JarvisD1();
  unavailable.failPushTokens = true;
  assert.deepEqual(await listPushTokens(unavailable, OWNER), []);
});

test("Phase 2 routine helpers parse config_json and upsert the morning briefing default", async () => {
  const db = new JarvisD1();
  assert.deepEqual(await listPhase2JarvisRoutines(db, OWNER), []);
  db.routines.push(
    {
      routine_id: "r-valid",
      owner_id: OWNER,
      name: "Morning briefing",
      kind: "briefing",
      schedule: "08:00",
      active: 1,
      config_json: JSON.stringify({ hour: 8, minute: 15, timezone: "Asia/Kolkata", deadlineHours: 24 }),
      created_at: "2027-01-01T00:00:00.000Z",
      updated_at: "2027-01-01T00:00:00.000Z",
    },
    {
      routine_id: "r-broken",
      owner_id: OWNER,
      name: "Broken config",
      kind: "alert",
      schedule: null,
      active: 0,
      config_json: "{not-json",
      created_at: "2027-01-01T00:00:00.000Z",
      updated_at: "2027-01-01T00:00:00.000Z",
    },
  );
  const views = await listPhase2JarvisRoutines(db, OWNER);
  assert.equal(views.length, 2);
  assert.equal(views[0].config.hour, 8);
  assert.equal(views[0].active, true);
  assert.deepEqual(views[1].config, {});
  assert.equal(views[1].active, false);
  assert.deepEqual(await listPhase2JarvisRoutines(db, "other-owner"), []);

  const created = await upsertMorningBriefingRoutine(db, "fresh-owner", {}, new Date("2027-01-01T00:00:00.000Z"));
  assert.equal(created.kind, "briefing");
  assert.equal(created.schedule, "08:00");
  assert.equal(created.config.timezone, "Asia/Kolkata");
  assert.equal(created.config.deadlineHours, 24);
  assert.equal(created.active, true);

  const updated = await upsertMorningBriefingRoutine(
    db,
    "fresh-owner",
    { enabled: false, hour: 9, minute: 30, timezone: "UTC", deadlineHours: 12 },
    new Date("2027-01-02T00:00:00.000Z"),
  );
  assert.equal(updated.routineId, created.routineId, "upsert updates the existing briefing routine");
  assert.equal(updated.active, false);
  assert.equal(updated.schedule, "09:30");
  assert.equal(updated.config.timezone, "UTC");
  assert.equal(updated.config.deadlineHours, 12);
});

test("Phase 2 tryExpoPush covers disabled, bearer, non-ok, and network-failure paths", async () => {
  const disabled = await tryExpoPush({}, ["ExponentPushToken[a]"], "t", "b", {}, async () => {
    throw new Error("fetch must not be called");
  });
  assert.equal(disabled, 0);
  assert.equal(await tryExpoPush({ EXPO_PUSH_ENABLED: "yes" }, [], "t", "b", {}, async () => {
    throw new Error("fetch must not be called");
  }), 0);

  let headers: Record<string, string> = {};
  const ok = await tryExpoPush(
    { EXPO_PUSH_ENABLED: "1", EXPO_ACCESS_TOKEN: "test-token" },
    ["ExponentPushToken[a]", "ExponentPushToken[b]"],
    "Title",
    "Body",
    { kind: "briefing" },
    async (_input, init) => {
      headers = (init?.headers ?? {}) as Record<string, string>;
      return new Response(JSON.stringify({ data: [{ status: "ok" }, { status: "error" }] }), { status: 200 });
    },
  );
  assert.equal(ok, 1);
  assert.equal(headers.Authorization, "Bearer test-token");

  const badStatus = await tryExpoPush({ EXPO_PUSH_ENABLED: "true" }, ["ExponentPushToken[a]"], "t", "b", {}, async () =>
    new Response("upstream error", { status: 503 }),
  );
  assert.equal(badStatus, 0);
  const thrown = await tryExpoPush({ EXPO_PUSH_ENABLED: "true" }, ["ExponentPushToken[a]"], "t", "b", {}, async () => {
    throw new Error("network down");
  });
  assert.equal(thrown, 0);
});

test("Phase 2 queueDeadlineSoonAlerts skips unparseable deadline_at rows", async () => {
  const db = new JarvisD1();
  db.memories.push({
    memory_id: "bad-iso",
    owner_id: OWNER,
    category: "commitment",
    content: "Broken structured timestamp",
    confirmed: 1,
    created_at: "2027-01-01T00:00:00.000Z",
    updated_at: "2027-01-01T00:00:00.000Z",
    deadline_at: "not-a-date",
    deleted_at: null,
  });
  const queued = await runJarvisScheduled(envWith(db), new Date("2027-01-01T10:00:00.000Z"));
  assert.equal(queued.briefingsDelivered, 0);
  assert.equal(db.pendingAlerts.length, 0, "an unparseable deadline_at is skipped instead of invented");
});

test("Phase 2 chat inject re-export matches the chat-context builder", () => {
  assert.equal(buildInjectableChatContextBlock, buildJarvisChatContextBlock);
  assert.notEqual(buildInjectableChatContextBlock, buildPhase2ChatContextBlock);
});

/* --------------------------------- Phase 2 completion: push, triggers, config */

test("POST /reminders and /alerts attempt Expo push immediately and record ticket metadata only", async () => {
  const db = new JarvisD1();
  db.stateRow = { mode: "ambient", updated_at: "2027-01-02T00:00:00.000Z" };
  db.owners = [{ owner_id: OWNER, mode: "ambient" }];
  await upsertPushToken(db, OWNER, "ExponentPushToken[device-1]", "android");
  let fetchCalls = 0;
  const fakeFetch = (async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ data: [{ id: "ticket-1", status: "ok" }] }), { status: 200 });
  }) as typeof fetch;

  const env = envWith(db, { EXPO_PUSH_ENABLED: "true" });
  const reminder = await handleJarvisRequest(
    jsonRequest("/api/jarvis/reminders", { message: "Call the sponsor" }),
    "/api/jarvis/reminders",
    env,
    OWNER,
    fakeFetch,
  );
  assert.equal(reminder?.status, 201);
  const at = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const deadline = await handleJarvisRequest(
    jsonRequest("/api/jarvis/alerts", { kind: "deadline_soon", title: "Sponsor due", at }),
    "/api/jarvis/alerts",
    env,
    OWNER,
    fakeFetch,
  );
  assert.equal(deadline?.status, 201);
  assert.equal(fetchCalls, 2);
  assert.equal(db.pendingAlerts.length, 2);
  for (const row of db.pendingAlerts) {
    assert.equal(row.delivered_at, null, "Expo ticket ok must not set delivered_at");
    const payload = JSON.parse(String(row.payload_json)) as { push?: { ok?: number; tickets?: Array<{ id?: string; status?: string }> } };
    assert.equal(payload.push?.ok, 1);
    assert.equal(payload.push?.tickets?.[0]?.id, "ticket-1");
    assert.equal(payload.push?.tickets?.[0]?.status, "ok");
    assert.equal(String(row.payload_json).includes("ExponentPushToken"), false, "never store device tokens");
  }

  const disabledDb = new JarvisD1();
  disabledDb.stateRow = { mode: "ambient", updated_at: "2027-01-02T00:00:00.000Z" };
  await upsertPushToken(disabledDb, OWNER, "ExponentPushToken[device-1]", "android");
  let disabledCalls = 0;
  const disabledRes = await handleJarvisRequest(
    jsonRequest("/api/jarvis/reminders", { message: "No push" }),
    "/api/jarvis/reminders",
    envWith(disabledDb),
    OWNER,
    (async () => {
      disabledCalls += 1;
      return new Response("should not be called");
    }) as typeof fetch,
  );
  assert.equal(disabledRes?.status, 201);
  assert.equal(disabledCalls, 0);
});

test("sponsor_reply_pending is queued only from structured category and deduped per day", async () => {
  const db = new JarvisD1();
  db.owners = [{ owner_id: OWNER, mode: "ambient" }];
  db.memories.push(
    {
      memory_id: "sponsor-1",
      owner_id: OWNER,
      category: "sponsor_reply_pending",
      content: "Await sponsor invoice reply",
      confirmed: 1,
      created_at: "2027-01-01T00:00:00.000Z",
      updated_at: "2027-01-01T00:00:00.000Z",
      deleted_at: null,
    },
    {
      memory_id: "free-text",
      owner_id: OWNER,
      category: "commitment",
      content: "Please follow up with the sponsor tomorrow",
      confirmed: 1,
      created_at: "2027-01-01T00:00:00.000Z",
      updated_at: "2027-01-01T00:00:00.000Z",
      deleted_at: null,
    },
  );
  const now = new Date("2027-01-02T10:00:00.000Z");
  await runJarvisScheduled(envWith(db), now);
  await runJarvisScheduled(envWith(db), now);
  const alerts = db.pendingAlerts.filter((row) => row.kind === "sponsor_reply_pending");
  assert.equal(alerts.length, 1, "only the structured category produces one deduped alert");
  assert.ok(String(alerts[0].dedupe_key).startsWith("sponsor_reply_pending:sponsor-1:"));
});

test("internal_skill_jobs failed alerts are queued and deduped by job id per day", async () => {
  const db = new JarvisD1();
  db.owners = [{ owner_id: OWNER, mode: "ambient" }];
  db.internalSkillJobs.push(
    {
      job_id: "internal-job-1",
      owner_id: OWNER,
      skill_id: "file_management",
      tool_name: "device_read_file",
      status: "failed",
      error: "timeout",
      created_at: "2027-01-02T08:00:00.000Z",
      updated_at: "2027-01-02T09:00:00.000Z",
    },
    {
      job_id: "internal-job-old",
      owner_id: OWNER,
      skill_id: "file_management",
      tool_name: "device_read_file",
      status: "failed",
      error: "old",
      created_at: "2026-12-01T08:00:00.000Z",
      updated_at: "2026-12-01T09:00:00.000Z",
    },
  );
  const now = new Date("2027-01-02T10:00:00.000Z");
  await runJarvisScheduled(envWith(db), now);
  await runJarvisScheduled(envWith(db), now);
  const alerts = db.pendingAlerts.filter((row) => row.kind === "skill_job_failed");
  assert.equal(alerts.length, 1, "recent failed internal job queues once; old job is outside 24h");
  assert.ok(String(alerts[0].dedupe_key).startsWith("internal_job_failed:internal-job-1:"));
  assert.match(String(alerts[0].payload_json), /timeout/);
});

test("config routines API validates config_json and drives briefing window + deadline threshold", async () => {
  const db = new JarvisD1();
  const badHour = await handleJarvisRequest(
    jsonRequest("/api/jarvis/routines", { kind: "morning_briefing", config: { hour: 24, minute: 0, timezone: "UTC", enabled: true } }),
    "/api/jarvis/routines",
    envWith(db),
    OWNER,
  );
  assert.equal(badHour?.status, 400);
  const badZone = await handleJarvisRequest(
    jsonRequest("/api/jarvis/routines", { kind: "morning_briefing", config: { hour: 8, minute: 0, timezone: "Mars/Olympus" } }),
    "/api/jarvis/routines",
    envWith(db),
    OWNER,
  );
  assert.equal(badZone?.status, 400);

  const briefing = await handleJarvisRequest(
    jsonRequest("/api/jarvis/routines", { kind: "morning_briefing", config: { hour: 12, minute: 0, timezone: "UTC", enabled: true } }),
    "/api/jarvis/routines",
    envWith(db),
    OWNER,
  );
  assert.equal(briefing?.status, 201);
  const briefingRoutine = ((await briefing?.json()) as { routine: { id?: string; routineId?: string } }).routine;
  const briefingId = briefingRoutine.id ?? briefingRoutine.routineId ?? "";
  const threshold = await handleJarvisRequest(
    jsonRequest("/api/jarvis/routines", { kind: "deadline_threshold", config: { hours: 48 } }),
    "/api/jarvis/routines",
    envWith(db),
    OWNER,
  );
  assert.equal(threshold?.status, 201);

  const listed = (await (await handleJarvisRequest(
    new Request("https://worker.example/api/jarvis/routines"),
    "/api/jarvis/routines",
    envWith(db),
    OWNER,
  ))?.json()) as { routines: Array<{ id: string; kind: string; config: Record<string, unknown> }> };
  assert.equal(listed.routines.length, 2);
  assert.equal(listed.routines.find((row) => row.kind === "deadline_threshold")?.config.hours, 48);

  db.owners = [{ owner_id: OWNER, mode: "ambient" }];
  db.memories.push({
    memory_id: "m-48",
    owner_id: OWNER,
    category: "commitment",
    content: "Deadline in 40 hours",
    confirmed: 1,
    created_at: "2027-01-01T00:00:00.000Z",
    updated_at: "2027-01-01T00:00:00.000Z",
    deadline_at: "2027-01-03T16:00:00.000Z",
    deleted_at: null,
  });
  // 2027-01-02T12:10Z is inside 12:00 UTC window; 40h deadline is only visible with 48h threshold.
  const scheduled = await runJarvisScheduled(envWith(db), new Date("2027-01-02T12:10:00.000Z"));
  assert.equal(scheduled.briefingsDelivered, 1);
  assert.equal(db.pendingAlerts.filter((row) => row.kind === "deadline_soon").length, 1);

  const disabled = await handleJarvisRequest(
    jsonRequest(`/api/jarvis/routines/${briefingId}`, { config: { enabled: false } }, "PATCH"),
    `/api/jarvis/routines/${briefingId}`,
    envWith(db),
    OWNER,
  );
  assert.equal(disabled?.status, 200);
  assert.equal(((await disabled?.json()) as { routine: { active: boolean } }).routine.active, false);
});

test("PATCH /api/jarvis/commitments/:id carries deadline_at and accepts an explicit ISO update", async () => {
  const db = new JarvisD1();
  const firstDeadline = "2027-02-01T09:00:00.000Z";
  const created = await handleJarvisRequest(
    jsonRequest("/api/jarvis/commitments", { content: "Send contract", deadlineAt: firstDeadline }),
    "/api/jarvis/commitments",
    envWith(db),
    OWNER,
  );
  assert.equal(created?.status, 201);
  const id = ((await created?.json()) as { commitment: { id: string } }).commitment.id;
  assert.equal(db.memories[0].deadline_at, firstDeadline);

  const carried = await handleJarvisRequest(
    jsonRequest(`/api/jarvis/commitments/${id}`, { content: "Send signed contract" }, "PATCH"),
    `/api/jarvis/commitments/${id}`,
    envWith(db),
    OWNER,
  );
  assert.equal(carried?.status, 200);
  const carriedPayload = (await carried?.json()) as { commitment: { deadlineAt?: string } };
  assert.equal(carriedPayload.commitment.deadlineAt, firstDeadline);
  assert.equal(db.memories[1].deadline_at, firstDeadline);

  const secondDeadline = "2027-02-05T12:00:00.000Z";
  const updated = await handleJarvisRequest(
    jsonRequest(`/api/jarvis/commitments/${db.memories[1].memory_id}`, { content: "Send final contract", deadlineAt: secondDeadline }, "PATCH"),
    `/api/jarvis/commitments/${db.memories[1].memory_id}`,
    envWith(db),
    OWNER,
  );
  assert.equal(updated?.status, 200);
  assert.equal(db.memories[2].deadline_at, secondDeadline);

  const invalid = await handleJarvisRequest(
    jsonRequest(`/api/jarvis/commitments/${db.memories[2].memory_id}`, { content: "Bad", deadlineAt: "someday" }, "PATCH"),
    `/api/jarvis/commitments/${db.memories[2].memory_id}`,
    envWith(db),
    OWNER,
  );
  assert.equal(invalid?.status, 400);
});
