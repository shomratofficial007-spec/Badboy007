/**
 * Internal session/worktree dev tooling.
 *
 * Explicitly disabled unless the Owner sets INTERNAL_DEVTOOLS_ENABLED=true on
 * the Worker. It manages Developer-session metadata in D1 and produces safe
 * worktree plans; it never runs shell/git commands from the Worker.
 */
import { optionalString, requireString } from "./validation.ts";
import type { InternalSkillContext, InternalSkillDefinition } from "./types.ts";

const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/;
const SESSION_ID_PATTERN = /^[a-f0-9-]{8,64}$/i;

function requireSessionStorage(context: InternalSkillContext) {
  if (context.env.INTERNAL_DEVTOOLS_ENABLED !== "true") {
    throw new Error("Internal dev tools are disabled. The Owner must explicitly set INTERNAL_DEVTOOLS_ENABLED=true on the Worker.");
  }
  if (!context.db || !context.ownerId) {
    throw new Error("Session/worktree storage is unavailable for this request.");
  }
  return { db: context.db, ownerId: context.ownerId };
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .split("-")
    .filter(Boolean)
    .join("-")
    .slice(0, 48);
  return slug || "session";
}

function validateBranch(raw: string | undefined): string {
  const branch = raw?.trim() || `worktree/${slugify("session")}`;
  if (!BRANCH_PATTERN.test(branch) || branch.includes("..") || branch.startsWith("/") || branch.endsWith("/")) {
    throw new Error("Branch name is invalid.");
  }
  return branch.slice(0, 100);
}

function worktreePlan(title: string, branch: string, workspace?: string) {
  const slug = slugify(title);
  const workspaceValue = workspace || "/workspace";
  let baseEnd = workspaceValue.length;
  while (baseEnd > 0 && workspaceValue[baseEnd - 1] === "/") baseEnd -= 1;
  const base = workspaceValue.slice(0, baseEnd);
  return {
    sessionSlug: slug,
    branch,
    workspace: `${base}/.worktrees/${slug}`,
    executed: false,
    note: "Plan only. No shell, git command, or filesystem change was performed by the Worker.",
  };
}

export const sessionWorktreeSkill: InternalSkillDefinition = {
  id: "session_worktree",
  name: "Session & Worktree Management",
  nameBn: "সেশন ও ওয়ার্কট্রি পরিচালনা",
  description: "Developer session registry and worktree planning, enabled only by explicit Owner Worker configuration.",
  risk: "high_privilege",
  requiresApproval: true,
  configured: (env) => env.INTERNAL_DEVTOOLS_ENABLED === "true",
  unconfiguredReason: "Explicit configuration required: set INTERNAL_DEVTOOLS_ENABLED=true on the Worker.",
  notes: "Disabled by default. Stores session metadata in D1 and produces worktree plans; never runs git/shell from the Worker.",
  tools: [
    {
      name: "session_create",
      label: "Create dev session",
      description: "Create a Developer session metadata record with a worktree plan.",
      sideEffecting: true,
      inputs: [
        { name: "title", type: "string", required: true, maxLength: 120, description: "Session title" },
        { name: "branch", type: "string", required: false, maxLength: 100, description: "Branch name" },
        { name: "workspace", type: "string", required: false, maxLength: 200, description: "Optional workspace label/path" },
      ],
      async execute(inputs, context) {
        const { db, ownerId } = requireSessionStorage(context);
        const title = requireString(inputs, "title", { maxLength: 120 });
        const branch = validateBranch(optionalString(inputs, "branch", { maxLength: 100 }));
        const workspace = optionalString(inputs, "workspace", { maxLength: 200 })
          ?? context.env.INTERNAL_DEVTOOLS_WORKSPACE?.trim()
          ?? undefined;
        const plan = worktreePlan(title, branch, workspace);
        const sessionId = crypto.randomUUID();
        const now = context.now.toISOString();
        const result = await db.prepare(
          `INSERT INTO internal_dev_sessions (session_id, owner_id, title, branch, status, workspace, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
        ).bind(sessionId, ownerId, title, branch, workspace ?? null, now, now).run();
        if (!result.success) throw new Error("Dev session could not be stored.");
        const payload = { sessionId, title, ...plan, status: "active", createdAt: now };
        return { output: JSON.stringify(payload), source: "internal:session_worktree/session_create", raw: payload, trusted: true };
      },
    },
    {
      name: "worktree_list",
      label: "List sessions/worktrees",
      description: "List Owner-scoped Developer session metadata records.",
      sideEffecting: false,
      inputs: [],
      async execute(_inputs, context) {
        const { db, ownerId } = requireSessionStorage(context);
        const res = await db.prepare(
          `SELECT session_id, title, branch, status, workspace, created_at, updated_at
           FROM internal_dev_sessions WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100`,
        ).bind(ownerId).all<{
          session_id: string; title: string; branch: string; status: string;
          workspace: string | null; created_at: string; updated_at: string;
        }>();
        const sessions = (res.results ?? []).map((row) => ({
          id: row.session_id, title: row.title, branch: row.branch, status: row.status,
          workspace: row.workspace, createdAt: row.created_at, updatedAt: row.updated_at,
        }));
        const payload = { sessions, count: sessions.length };
        return { output: JSON.stringify(payload), source: "internal:session_worktree/worktree_list", raw: payload, trusted: true };
      },
    },
    {
      name: "worktree_ops",
      label: "Worktree operations",
      description: "Plan a worktree or archive a session record (no shell/git execution).",
      sideEffecting: true,
      inputs: [
        { name: "action", type: "string", required: true, maxLength: 20, description: "plan or archive" },
        { name: "title", type: "string", required: false, maxLength: 120, description: "Session title for plan" },
        { name: "branch", type: "string", required: false, maxLength: 100, description: "Branch name" },
        { name: "workspace", type: "string", required: false, maxLength: 200, description: "Workspace label/path" },
        { name: "session_id", type: "string", required: false, maxLength: 64, description: "Session id for archive" },
      ],
      async execute(inputs, context) {
        const { db, ownerId } = requireSessionStorage(context);
        const action = requireString(inputs, "action", { maxLength: 20 }).toLowerCase();
        if (action === "plan") {
          const title = requireString(inputs, "title", { maxLength: 120 });
          const branch = validateBranch(optionalString(inputs, "branch", { maxLength: 100 }));
          const workspace = optionalString(inputs, "workspace", { maxLength: 200 })
            ?? context.env.INTERNAL_DEVTOOLS_WORKSPACE?.trim()
            ?? undefined;
          const plan = worktreePlan(title, branch, workspace);
          return { output: JSON.stringify(plan), source: "internal:session_worktree/worktree_ops", raw: plan, trusted: true };
        }
        if (action === "archive") {
          const sessionId = requireString(inputs, "session_id", { maxLength: 64, pattern: SESSION_ID_PATTERN });
          const now = context.now.toISOString();
          const result = await db.prepare(
            `UPDATE internal_dev_sessions SET status = 'archived', updated_at = ?
             WHERE session_id = ? AND owner_id = ?`,
          ).bind(now, sessionId, ownerId).run();
          if (!result.success || (result.meta?.changes ?? 0) < 1) {
            throw new Error("Session not found.");
          }
          const payload = { sessionId, status: "archived", updatedAt: now };
          return { output: JSON.stringify(payload), source: "internal:session_worktree/worktree_ops", raw: payload, trusted: true };
        }
        throw new Error("action must be plan or archive.");
      },
    },
  ],
};

