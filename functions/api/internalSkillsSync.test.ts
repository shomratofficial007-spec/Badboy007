/**
 * D1 ai_skills sync tests (additive metadata only).
 * Does not modify existing internalSkills.test.ts behavior.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { INTERNAL_SKILLS } from "./internalSkills/registry.ts";
import {
  clearLazySyncThrottleForTests,
  countAiSkillsForOwner,
  LAZY_SYNC_THROTTLE_MS,
  maybeLazySyncInternalSkills,
  syncInternalSkillsToD1,
} from "./internalSkills/sync.ts";
import { handleInternalSkillCapabilityRoutes } from "./internalSkills/http.ts";
import type { InternalSkillDatabase, InternalSkillStatement } from "./internalSkills/types.ts";

interface AiSkillRow {
  skill_id: string;
  owner_id: string;
  name: string;
  category: string;
  preferred_source: string;
  allowed_sources: string;
  risk: string;
  approval_required: number;
  configured: number;
  metadata_json: string;
  created_at: string;
  updated_at: string;
}

class AiSkillsMemoryDb implements InternalSkillDatabase {
  rows = new Map<string, AiSkillRow>();

  prepare(query: string): InternalSkillStatement {
    let values: unknown[] = [];
    const q = query.replace(/\s+/g, " ").trim();
    const stmt: InternalSkillStatement = {
      bind: (...args: unknown[]) => {
        values = args;
        return stmt;
      },
      run: async () => {
        if (q.startsWith("INSERT OR IGNORE INTO ai_skills")) {
          const [
            skill_id,
            owner_id,
            name,
            category,
            allowed_sources,
            risk,
            approval_required,
            metadata_json,
            created_at,
            updated_at,
          ] = values as [
            string,
            string,
            string,
            string,
            string,
            string,
            number,
            string,
            string,
            string,
          ];
          const key = `${skill_id}:${owner_id}`;
          if (this.rows.has(key)) {
            return { success: true, meta: { changes: 0 } };
          }
          this.rows.set(key, {
            skill_id,
            owner_id,
            name,
            category,
            preferred_source: "internal",
            allowed_sources,
            risk,
            approval_required,
            configured: 0,
            metadata_json,
            created_at,
            updated_at,
          });
          return { success: true, meta: { changes: 1 } };
        }
        throw new Error(`unexpected run query: ${q}`);
      },
      all: async <T>() => {
        throw new Error(`unexpected all query: ${q}`);
      },
      first: async <T>() => {
        if (q.includes("COUNT(*)") && q.includes("FROM ai_skills")) {
          const [owner_id] = values as string[];
          const c = [...this.rows.values()].filter((r) => r.owner_id === owner_id).length;
          return { c } as T;
        }
        throw new Error(`unexpected first query: ${q}`);
      },
    };
    return stmt;
  }

  rowsForOwner(ownerId: string): AiSkillRow[] {
    return [...this.rows.values()].filter((r) => r.owner_id === ownerId);
  }
}

const OWNER = "test-owner-sync-v1";
const OTHER = "other-owner-v1";

function jsonRequest(url: string, method: string, body?: unknown) {
  return new Request(`https://worker.example${url}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("sync is idempotent: second call inserts 0 and preserves row count", async () => {
  const db = new AiSkillsMemoryDb();
  const first = await syncInternalSkillsToD1(db, OWNER);
  assert.equal(first.registryCount, INTERNAL_SKILLS.length);
  assert.equal(first.inserted, INTERNAL_SKILLS.length);
  assert.equal(first.totalForOwner, INTERNAL_SKILLS.length);

  const second = await syncInternalSkillsToD1(db, OWNER);
  assert.equal(second.inserted, 0);
  assert.equal(second.totalForOwner, INTERNAL_SKILLS.length);
  assert.equal(db.rowsForOwner(OWNER).length, INTERNAL_SKILLS.length);
});

test("fresh owner sync creates N rows matching registry size", async () => {
  const db = new AiSkillsMemoryDb();
  const result = await syncInternalSkillsToD1(db, OWNER);
  assert.equal(result.totalForOwner, INTERNAL_SKILLS.length);
  assert.equal(result.inserted, INTERNAL_SKILLS.length);
  const ids = new Set(db.rowsForOwner(OWNER).map((r) => r.skill_id));
  for (const skill of INTERNAL_SKILLS) {
    assert.ok(ids.has(skill.id), `missing ${skill.id}`);
  }
});

test("unauthenticated POST sync returns 401 and writes 0 rows", async () => {
  const db = new AiSkillsMemoryDb();
  const res = await handleInternalSkillCapabilityRoutes(
    jsonRequest("/api/capabilities/internal-skills/sync", "POST"),
    "/api/capabilities/internal-skills/sync",
    { AGENT_DB: db },
    "",
  );
  assert.ok(res);
  assert.equal(res.status, 401);
  assert.equal(db.rowsForOwner(OWNER).length, 0);
  assert.equal(db.rows.size, 0);
});

test("unauthenticated GET list returns 401 and writes 0 rows", async () => {
  const db = new AiSkillsMemoryDb();
  const res = await handleInternalSkillCapabilityRoutes(
    jsonRequest("/api/capabilities/internal-skills", "GET"),
    "/api/capabilities/internal-skills",
    { AGENT_DB: db },
    "",
  );
  assert.ok(res);
  assert.equal(res.status, 401);
  assert.equal(db.rows.size, 0);
});

test("no secrets written: metadata_json and fields lack url/key/token patterns", async () => {
  const db = new AiSkillsMemoryDb();
  await syncInternalSkillsToD1(db, OWNER);
  // Flag actual secret *values* / credential URLs, not binding *names* in docs
  // (e.g. notes may say "needs TAVILY_API_KEY" without storing the key).
  const secretValueLike =
    /bearer\s+[a-z0-9._\-]+|sk-[a-z0-9]{10,}|password\s*[:=]\s*\S+|https?:\/\/[^\s"']+:[^\s"']+@/i;
  for (const row of db.rowsForOwner(OWNER)) {
    assert.equal(row.preferred_source, "internal");
    assert.ok(!secretValueLike.test(row.name), row.name);
    assert.ok(!secretValueLike.test(row.category), row.category);
    assert.ok(!secretValueLike.test(row.metadata_json), row.metadata_json);
    assert.ok(!secretValueLike.test(row.allowed_sources), row.allowed_sources);
    // configured defaults to 0; runtime config lives elsewhere
    assert.equal(row.configured, 0);
    // Never store raw endpoint/token fields as top-level columns
    assert.equal("endpoint" in (JSON.parse(row.metadata_json) as object), false);
    assert.equal("token" in (JSON.parse(row.metadata_json) as object), false);
    assert.equal("apiKey" in (JSON.parse(row.metadata_json) as object), false);
  }
});

test("owner_id comes from authenticated context, not client body", async () => {
  const db = new AiSkillsMemoryDb();
  const res = await handleInternalSkillCapabilityRoutes(
    jsonRequest("/api/capabilities/internal-skills/sync", "POST", { ownerId: OTHER }),
    "/api/capabilities/internal-skills/sync",
    { AGENT_DB: db },
    OWNER,
  );
  assert.ok(res);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { ownerId: string; totalForOwner: number };
  assert.equal(body.ownerId, OWNER);
  assert.equal(db.rowsForOwner(OWNER).length, INTERNAL_SKILLS.length);
  assert.equal(db.rowsForOwner(OTHER).length, 0);
});

test("auto-add: new registry-shaped insert appears on next sync; existing preserved", async () => {
  const db = new AiSkillsMemoryDb();
  await syncInternalSkillsToD1(db, OWNER);
  const before = db.rowsForOwner(OWNER).length;
  assert.equal(before, INTERNAL_SKILLS.length);

  // Simulate a future registry entry by direct INSERT OR IGNORE of an extra skill_id
  // (mirrors what would happen if INTERNAL_SKILLS grew — sync iterates the registry).
  // We prove INSERT OR IGNORE preserves existing and can add new by calling prepare path.
  const extraId = "future_skill_example";
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT OR IGNORE INTO ai_skills (
          skill_id, owner_id, name, category, preferred_source, allowed_sources,
          risk, approval_required, configured, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'internal', ?, ?, ?, 0, ?, ?, ?)`,
    )
    .bind(
      extraId,
      OWNER,
      "Future Skill",
      "future_skill_example",
      JSON.stringify(["internal", "connected", "adapter"]),
      "read_only",
      0,
      JSON.stringify({ description: "simulated auto-add" }),
      now,
      now,
    )
    .run();

  assert.equal(db.rowsForOwner(OWNER).length, before + 1);
  // Re-sync must not drop or duplicate the original 12
  const again = await syncInternalSkillsToD1(db, OWNER);
  assert.equal(again.inserted, 0);
  assert.equal(db.rowsForOwner(OWNER).length, before + 1);
  assert.ok(db.rowsForOwner(OWNER).some((r) => r.skill_id === extraId));
  for (const skill of INTERNAL_SKILLS) {
    assert.ok(db.rowsForOwner(OWNER).some((r) => r.skill_id === skill.id));
  }
});

test("lazy sync is throttled: second call within window does not re-sync", async () => {
  clearLazySyncThrottleForTests();
  const db = new AiSkillsMemoryDb();
  const t0 = 1_000_000;
  const first = await maybeLazySyncInternalSkills(db, OWNER, t0);
  assert.ok(first);
  assert.equal(first.inserted, INTERNAL_SKILLS.length);

  const second = await maybeLazySyncInternalSkills(db, OWNER, t0 + 1_000);
  assert.equal(second, null);

  // After throttle window, count is already full so still null (no work)
  const third = await maybeLazySyncInternalSkills(db, OWNER, t0 + LAZY_SYNC_THROTTLE_MS + 1);
  assert.equal(third, null);
  assert.equal(await countAiSkillsForOwner(db, OWNER), INTERNAL_SKILLS.length);
});

test("authenticated POST sync returns counts without secrets", async () => {
  const db = new AiSkillsMemoryDb();
  const res = await handleInternalSkillCapabilityRoutes(
    jsonRequest("/api/capabilities/internal-skills/sync", "POST"),
    "/api/capabilities/internal-skills/sync",
    { AGENT_DB: db },
    OWNER,
  );
  assert.ok(res);
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.ok, true);
  assert.equal(body.ownerId, OWNER);
  assert.equal(body.registryCount, INTERNAL_SKILLS.length);
  assert.equal(body.inserted, INTERNAL_SKILLS.length);
  const text = JSON.stringify(body);
  assert.ok(!/api[_-]?key|bearer|sk-|password/i.test(text));
});
