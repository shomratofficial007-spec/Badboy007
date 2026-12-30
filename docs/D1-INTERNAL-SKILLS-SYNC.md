# D1 Internal Skills Sync Contract (for future D1 PR)

> **Audience:** Separate AI / agent that will implement the D1-backed `ai_skills` metadata sync **after** PR #262 merges.
> **Rule:** Branch from `main` **after** PR #262 is merged. Do **not** branch from `feat/capability-catalog-*` (those branches are orphaned; their work was reimplemented in PR #262).

This document is the **locked extension contract**. Follow it exactly. Do not modify PR #262 internals listed in section H.

---

## A) Migration numbering

| PR | Migration file | Notes |
|----|----------------|-------|
| **PR #262** | `migrations/0007_internal_skills.sql` | Highest migration on this branch. Creates `internal_skill_settings`, `internal_skill_jobs`, `internal_workspace_files`, `internal_dev_sessions`, and rebuilds `capabilities` to allow `source_type = 'internal'`. |
| **D1 PR (future)** | `migrations/0008_ai_skills_sync.sql` (or higher if 0007+ already exist on main by then) | **Must** use the next free number. |

**Hard rules:**

- Do **NOT** edit `0007_internal_skills.sql` destructively.
- Do **NOT** reuse migration number 0007.
- Do **NOT** drop or alter columns of tables created by 0007 in a breaking way.
- `ai_skills` is **ADDITIVE metadata only**; it does **not** replace `internal_skill_settings`.

---

## B) New table contract (`ai_skills`)

Create an additive metadata table. **Never store secrets, URLs with credentials, API keys, tokens, or provider endpoints.**

Suggested schema (adjust only if main has drifted; keep the intent):

```sql
-- migrations/0008_ai_skills_sync.sql
-- Additive metadata for internal skills discovery/sync.
-- Does NOT replace internal_skill_settings (enable/disable remains there).
-- No secrets, no credential URLs, no keys.

CREATE TABLE IF NOT EXISTS ai_skills (
  owner_id TEXT NOT NULL,
  skill_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT,
  preferred_source TEXT NOT NULL DEFAULT 'internal',
  allowed_sources TEXT NOT NULL,          -- JSON array string, e.g. '["internal","connected","adapter"]'
  risk TEXT NOT NULL,                     -- read_only | side_effect | high_privilege
  approval_required INTEGER NOT NULL DEFAULT 0 CHECK (approval_required IN (0, 1)),
  metadata TEXT,                          -- optional JSON blob of non-secret fields only
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, skill_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_skills_owner_updated
  ON ai_skills(owner_id, updated_at DESC);
```

**Rules:**

- `ai_skills` = metadata mirror of the **code** registry for each owner.
- Enable/disable stays in `internal_skill_settings` (PR #262).
- Jobs/device bridge stay in `internal_skill_jobs` (PR #262).
- Sync must be idempotent: re-running for the same owner produces the same rows.

---

## C) Routes the D1 PR will add

1. **Explicit Owner-auth sync**
   - `POST /api/capabilities/internal-skills/sync`
   - Requires verified Owner auth.
   - Reads `INTERNAL_SKILLS` from the code registry and upserts into `ai_skills` for that `owner_id`.
   - Returns count of inserted/updated rows; never returns secrets.

2. **Lazy sync (throttled) inside existing list handler**
   - Hook point: the existing `GET /api/capabilities/internal-skills` handler.
   - Location: `functions/api/internalSkills/http.ts` → `handleInternalSkillCapabilityRoutes`.
   - Pattern: **minimal diff** — before the existing `return json({ skills: await listInternalSkillViews(...) })`, add a small throttled sync call (e.g. at most once per N minutes per owner). Do **not** restructure the route, change response shape, or move the handler.

Existing routes that must keep working unchanged:

- `GET  /api/capabilities/internal-skills`
- `POST /api/capabilities/internal-skills/:id/toggle`
- `GET  /api/internal-skills/jobs/next`
- `GET  /api/internal-skills/jobs/:id`
- `POST /api/internal-skills/jobs/:id/result`

---

## D) File contract

| Action | Path | Notes |
|--------|------|-------|
| **Create** | `functions/api/internalSkills/sync.ts` | New file — zero conflict with PR #262. |
| **Create** | `functions/api/internalSkillsSync.test.ts` | New test file — does not touch existing `internalSkills.test.ts`. |
| **Update (additive only)** | `docs/AI-SUMMARY.md` | Small note that D1 metadata sync exists. |
| **Update (additive only)** | `docs/SKILLS-AND-MCP-CATALOG.md` | Link to this contract; note sync route. |
| **Update (additive only)** | `docs/USER-CAPABILITIES-BN.md` | One short Bangla note if user-facing. |

Do **not** create overlapping paths under `artifacts/mobile/lib/assistant/internalSkills/`.

---

## E) Registry contract (read-only for D1 PR)

- **Source of truth:** `functions/api/internalSkills/registry.ts` exports `INTERNAL_SKILLS`.
- D1 PR **reads** `INTERNAL_SKILLS`; it does **not** modify `registry.ts` (unless a later, separate PR adds a new skill).

### TypeScript shape (from PR #262)

```ts
export interface InternalSkillDefinition {
  id: InternalSkillId;           // skill_id
  name: string;
  nameBn: string;
  description: string;
  risk: "read_only" | "side_effect" | "high_privilege";
  requiresApproval: boolean;     // → approval_required
  configured(env: InternalSkillEnv): boolean;
  unconfiguredReason?: string;
  tools: InternalSkillToolDefinition[];
  notes?: string;
}

export const INTERNAL_SKILLS: readonly InternalSkillDefinition[];
```

Map into `ai_skills` roughly as:

| Column | From |
|--------|------|
| `skill_id` | `definition.id` |
| `name` | `definition.name` |
| `category` | optional; may use id or a fixed category map |
| `preferred_source` | always `"internal"` for these |
| `allowed_sources` | JSON `"[\"internal\",\"connected\",\"adapter\"]"` (align with catalog) |
| `risk` | `definition.risk` |
| `approval_required` | `definition.requiresApproval ? 1 : 0` |
| `metadata` | optional non-secret JSON (e.g. tool names, nameBn) — **never** env values or tokens |

---

## F) Auto-add proof (registry-driven)

- Sync **reads the CODE registry** (`INTERNAL_SKILLS`), **not** a migration seed list.
- Therefore: any new skill later added to `registry.ts` (and to `INTERNAL_SKILL_IDS`) will **auto-insert** on the next sync for every owner.
- Do not hardcode the 12 skill ids inside the sync implementation; always iterate `INTERNAL_SKILLS`.

---

## G) Tests the D1 PR must add

Implement in `functions/api/internalSkillsSync.test.ts` (and keep existing PR #262 tests green):

1. **Sync idempotent** — second `POST .../sync` for same owner does not duplicate rows; counts stable.
2. **Fresh owner → 12 rows** — after first sync, exactly one row per registry skill (currently 12).
3. **Unauthenticated → 0 rows / 401** — no owner identity ⇒ no inserts, proper auth error.
4. **No secrets** — response body and stored `metadata` must not contain API keys/tokens (grep-style assertion).
5. **`owner_id` from auth** — rows are keyed by the verified owner from the request, not a client-supplied id.
6. **New skill auto-insert (simulate)** — temporarily extend registry (or mock) with an extra skill; sync inserts it without schema change.
7. **Existing PR #262 tests still pass** — especially `functions/api/internalSkills.test.ts` and mobile internal-skills tests.
8. **Lazy sync throttled** — repeated `GET /api/capabilities/internal-skills` within the throttle window does not re-run full sync every time.

---

## H) Explicit non-touch list (D1 PR must not modify)

- `functions/api/internalSkills/registry.ts`
- `functions/api/internalSkills/service.ts`
- `functions/api/internalSkills/settings.ts`
- `artifacts/mobile/lib/assistant/internalSkills/*` (all device handlers)
- `migrations/0007_internal_skills.sql`

Only **additive** changes listed in sections B–D are allowed. The lazy-sync hook in `handleInternalSkillCapabilityRoutes` must be a **minimal** insertion before the existing return; no route restructure.

---

## Orphaned branches note

- `feat/capability-catalog-12-categories` and `feat/capability-catalog-fixes` are **orphaned**. Their work was reimplemented on the PR #262 branch (see commits that landed the 12 internal skills).
- **Do not branch from them.**
- Branch from `main` only **after** PR #262 merges.
- Owner may delete the orphaned branches at their discretion.

---

## Hook point summary (for implementers)

| What | Where |
|------|--------|
| Explicit sync route | New handler in `sync.ts`; wire from the same place other capability routes are dispatched |
| Lazy sync | `functions/api/internalSkills/http.ts` → `handleInternalSkillCapabilityRoutes`, inside the `GET /api/capabilities/internal-skills` branch, **before** `return json({ skills: ... })` |
| Registry read | `import { INTERNAL_SKILLS } from "./registry.ts"` |

---

*Contract locked with PR #262 preparation. D1 PR must merge main after #262 to avoid migration-number conflict.*
