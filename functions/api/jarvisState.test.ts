import assert from "node:assert/strict";
import test from "node:test";
import {
  JARVIS_MODES,
  buildJarvisBriefing,
  getJarvisState,
  handleJarvisRequest,
  runJarvisAnswer,
  runJarvisScheduled,
  selectJarvisRoute,
  setJarvisState,
} from "./jarvisState.ts";
import type { JarvisEnv } from "./jarvisState.ts";
import type { D1Database, D1PreparedStatement } from "./agentStorage.ts";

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
  memories: Row[] = [];
  githubLogin: string | null = null;
  /** Simulates a Worker whose migrations have not been applied yet. */
  failCounts = false;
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
    if (/SELECT github_login FROM github_connections/.test(sql)) {
      if (this.failCounts) throw new Error("no such table: github_connections");
      return this.githubLogin ? { github_login: this.githubLogin } : null;
    }
    if (/SELECT enabled FROM internal_skill_settings/.test(sql)) return null;
    if (/SELECT COUNT\(\*\) AS total FROM/.test(sql)) {
      if (this.failCounts) throw new Error("no such table");
      if (/agent_project_memory/.test(sql)) return { total: this.counts.memory };
      if (/jarvis_routines/.test(sql)) return { total: this.counts.routines };
      if (/internal_skill_settings/.test(sql)) return { total: this.counts.skills };
      if (/jarvis_pending_alerts/.test(sql)) {
        const ownerId = typeof values[0] === "string" ? (values[0] as string) : null;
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
    if (/SELECT owner_id, mode FROM jarvis_state/.test(sql)) return this.owners;
    if (/FROM jarvis_pending_alerts/.test(sql)) {
      // Deadline list and pending-alert list are both plain SELECTs here;
      // owner_id is always the first bound parameter in both statements.
      const ownerId = typeof values[0] === "string" ? (values[0] as string) : null;
      const limit = typeof values.at(-1) === "number" ? (values.at(-1) as number) : 50;
      return this.pendingAlerts
        .filter((row) => (ownerId ? row.owner_id === ownerId : true))
        .filter((row) => (sql.includes("kind = 'deadline_soon'") ? row.kind === "deadline_soon" : true))
        .filter((row) => (sql.includes("delivered_at IS NULL") ? !row.delivered_at : true))
        .filter((row) => (sql.includes("dismissed_at IS NULL") ? !row.dismissed_at : true))
        .slice(0, limit);
    }
    if (/SELECT memory_id, content, source, created_at, updated_at/.test(sql) && /agent_project_memory/.test(sql)) {
      // Both the list (owner_id, limit) and the single-row lookup
      // (owner_id, memory_id) bind owner first: never cross owners.
      const ownerId = typeof values[0] === "string" ? (values[0] as string) : null;
      const memoryId = typeof values[1] === "string" ? (values[1] as string) : null;
      const limit = typeof values.at(-1) === "number" ? (values.at(-1) as number) : 50;
      return this.memories
        .filter((row) => (ownerId ? row.owner_id === ownerId : true))
        .filter((row) => (memoryId ? row.memory_id === memoryId : true))
        .filter((row) => row.category === "commitment" && row.confirmed === 1 && !row.deleted_at)
        .slice(0, limit);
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
      const alertId = String(values[0]);
      // PRIMARY KEY alert_id: a repeated insert is ignored, never duplicated.
      if (this.pendingAlerts.some((row) => row.alert_id === alertId)) return 0;
      this.pendingAlerts.push({
        alert_id: alertId,
        owner_id: values[1],
        kind: values[2],
        payload_json: values[3],
        created_at: values[4],
        delivered_at: null,
        dismissed_at: null,
      });
      return 1;
    }
    if (/UPDATE jarvis_pending_alerts SET delivered_at/.test(sql)) {
      let changed = 0;
      for (const row of this.pendingAlerts) {
        if (row.owner_id === values[1] && !row.delivered_at && !row.dismissed_at) {
          row.delivered_at = values[0];
          changed += 1;
        }
      }
      return changed;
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
    ownersScanned: 0, briefingsDelivered: 0, alertsDelivered: 0, expiredDeliveriesRemoved: 0,
  });
});

test("runJarvisScheduled stays silent for off and quiet owners", async () => {
  const db = new JarvisD1();
  db.owners = [
    { owner_id: "owner-off", mode: "off" },
    { owner_id: "owner-quiet", mode: "quiet" },
  ];
  const result = await runJarvisScheduled(envWith(db));
  assert.equal(result.ownersScanned, 2);
  assert.equal(result.briefingsDelivered, 0);
  assert.equal(result.alertsDelivered, 0);
  assert.equal(db.deliveries.length, 0, "off/quiet owners must never receive a delivery");
});

test("runJarvisScheduled delivers one briefing per hour per active owner", async () => {
  const db = new JarvisD1();
  db.owners = [{ owner_id: OWNER, mode: "ambient" }];
  const now = new Date("2026-12-31T06:17:00.000Z");

  const first = await runJarvisScheduled(envWith(db), now);
  assert.equal(first.briefingsDelivered, 1);

  const second = await runJarvisScheduled(envWith(db), now);
  assert.equal(second.briefingsDelivered, 0, "the same hour must not produce a duplicate briefing");

  const later = await runJarvisScheduled(envWith(db), new Date("2026-12-31T12:17:00.000Z"));
  assert.equal(later.briefingsDelivered, 1, "a new hour produces a new briefing");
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
  const now = new Date("2026-12-31T06:17:00.000Z");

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
