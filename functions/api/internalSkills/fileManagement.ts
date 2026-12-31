/**
 * Internal file management skill.
 *
 * - Worker-side virtual workspace stored in D1 (`internal_workspace_files`),
 *   strictly owner-scoped and path-confined.
 * - Device-side sandboxed file access through the authenticated Worker<->device
 *   job bridge (never an external MCP server, never host filesystem access).
 *
 * No arbitrary shell execution is offered internally: shell stays a
 * Connected-MCP/devtools capability only.
 */
import { dispatchDeviceTool } from "./bridge.ts";
import { WORKSPACE_FILE_MAX_CHARS } from "./limits.ts";
import { optionalNumber, optionalString, requireString } from "./validation.ts";
import type { InternalSkillContext, InternalSkillDatabase, InternalSkillDefinition } from "./types.ts";

const MAX_WORKSPACE_FILE_CHARS = WORKSPACE_FILE_MAX_CHARS;
const MAX_WORKSPACE_FILES = 500;
const MAX_MATCHES = 100;
const DEFAULT_READ_LIMIT = 12_000;
// wrapUntrusted clips at 20,000 chars including its framing lines; keep the
// JSON page safely below that even when every character is JSON-escaped.
const MAX_READ_RESPONSE_JSON_CHARS = 18_000;

function requireWorkspace(context: InternalSkillContext): { db: InternalSkillDatabase; ownerId: string } {
  if (!context.db || !context.ownerId) {
    throw new Error("Worker virtual workspace storage is unavailable for this request.");
  }
  return { db: context.db, ownerId: context.ownerId };
}

export function normalizeWorkspacePath(raw: string): string {
  let path = raw.trim().replace(/\\/g, "/");
  if (path.startsWith("./")) path = path.slice(2);
  path = stripLeadingSlashes(path).replace(/\/+/g, "/");
  if (!path || path.length > 240) throw new Error("File path is invalid.");
  if (!/^[A-Za-z0-9._/-]+$/.test(path)) throw new Error("File path contains unsupported characters.");
  if (path.endsWith("/")) throw new Error("File path must point to a file.");
  const segments = path.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") throw new Error("File path is invalid.");
  }
  return segments.join("/");
}

function stripLeadingSlashes(value: string): string {
  let start = 0;
  while (start < value.length && value[start] === "/") start += 1;
  return value.slice(start);
}

function trimSlashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === "/") start += 1;
  while (end > start && value[end - 1] === "/") end -= 1;
  return value.slice(start, end);
}

function optionalWorkspacePrefix(inputs: Record<string, unknown>): string {
  const raw = optionalString(inputs, "prefix", { maxLength: 200 });
  if (!raw) return "";
  const cleaned = trimSlashes(raw.replace(/\\/g, "/"));
  if (!cleaned) return "";
  if (!/^[A-Za-z0-9._/-]+$/.test(cleaned) || cleaned.split("/").some((part) => part === ".." || part === ".")) {
    throw new Error("Prefix is invalid.");
  }
  return `${cleaned}/`;
}

async function listWorkspace(context: InternalSkillContext, prefix: string) {
  const { db, ownerId } = requireWorkspace(context);
  const res = await db.prepare(
    `SELECT path, updated_at, LENGTH(content) AS size FROM internal_workspace_files
     WHERE owner_id = ? ORDER BY path ASC LIMIT ?`,
  ).bind(ownerId, MAX_WORKSPACE_FILES).all<{ path: string; updated_at: string; size: number }>();
  return (res.results ?? [])
    .filter((row) => !prefix || row.path.startsWith(prefix))
    .map((row) => ({ path: row.path, size: Number(row.size) || 0, updatedAt: row.updated_at }));
}

async function readWorkspaceFile(context: InternalSkillContext, path: string) {
  const { db, ownerId } = requireWorkspace(context);
  const row = await db.prepare(
    `SELECT path, content, updated_at FROM internal_workspace_files
     WHERE owner_id = ? AND path = ? LIMIT 1`,
  ).bind(ownerId, path).first<{ path: string; content: string; updated_at: string }>();
  if (!row) throw new Error(`File not found: ${path}`);
  return row;
}

async function writeWorkspaceFile(context: InternalSkillContext, path: string, content: string) {
  const { db, ownerId } = requireWorkspace(context);
  const now = context.now.toISOString();
  const result = await db.prepare(
    `INSERT INTO internal_workspace_files (owner_id, path, content, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(owner_id, path) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`,
  ).bind(ownerId, path, content, now).run();
  if (!result.success) throw new Error("Workspace file could not be saved.");
  return { path, size: content.length, updatedAt: now };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function globToRegExp(glob: string): RegExp {
  if (glob.length > 200) throw new Error("Glob pattern is too long.");
  let pattern = "";
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          pattern += "(?:.*/)?";
          i += 2;
        } else {
          pattern += ".*";
          i += 1;
        }
      } else {
        pattern += "[^/]*";
      }
    } else if (char === "?") {
      pattern += "[^/]";
    } else {
      pattern += escapeRegExp(char);
    }
  }
  try {
    return new RegExp(`^${pattern}$`);
  } catch {
    throw new Error("Glob pattern is invalid.");
  }
}

function isPotentiallyUnsafeRegex(pattern: string): boolean {
  // Reject obvious nested-quantifier vectors before compiling a user pattern.
  return /\((?:[^()\\]|\\.)*[+*]\)[+*{]/.test(pattern) || /(?:\.\*){2,}/.test(pattern);
}

async function grepWorkspace(context: InternalSkillContext, patternText: string, prefix: string) {
  const { db, ownerId } = requireWorkspace(context);
  let regex: RegExp;
  try {
    regex = new RegExp(patternText, "i");
  } catch {
    throw new Error("Grep pattern is not a valid regular expression.");
  }
  const res = await db.prepare(
    `SELECT path, content FROM internal_workspace_files
     WHERE owner_id = ? ORDER BY path ASC LIMIT ?`,
  ).bind(ownerId, MAX_WORKSPACE_FILES).all<{ path: string; content: string }>();
  const matches: Array<{ path: string; line: number; text: string }> = [];
  for (const row of res.results ?? []) {
    if (prefix && !row.path.startsWith(prefix)) continue;
    const lines = row.content.split(/\r?\n/);
    for (let index = 0; index < lines.length && matches.length < MAX_MATCHES; index += 1) {
      if (regex.test(lines[index])) {
        matches.push({ path: row.path, line: index + 1, text: lines[index].slice(0, 200) });
      }
    }
    if (matches.length >= MAX_MATCHES) break;
  }
  return matches;
}

async function editWorkspaceFile(context: InternalSkillContext, path: string, find: string, replace: string) {
  const existing = await readWorkspaceFile(context, path);
  if (!existing.content.includes(find)) throw new Error("Edit target text was not found in the file.");
  const updated = existing.content.split(find).join(replace);
  if (updated.length > MAX_WORKSPACE_FILE_CHARS) {
    throw new Error(`File exceeds the ${MAX_WORKSPACE_FILE_CHARS}-character workspace limit.`);
  }
  return writeWorkspaceFile(context, path, updated);
}

function validateDevicePath(raw: string, allowEmpty = false): string {
  const trimmed = raw.trim();
  if (!trimmed && allowEmpty) return "";
  if (!trimmed || trimmed.length > 240) throw new Error("Device file path is invalid.");
  if (trimmed.startsWith("/") || trimmed.includes("\\") || trimmed.includes("..")) {
    throw new Error("Device file path must be a relative sandbox path without '..'.");
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(trimmed)) throw new Error("Device file path contains unsupported characters.");
  return trimmed;
}

export const fileManagementSkill: InternalSkillDefinition = {
  id: "file_management",
  name: "File Management",
  nameBn: "ফাইল পরিচালনা",
  description: "Owner-scoped Worker virtual workspace plus sandboxed device file access through the internal device bridge.",
  risk: "high_privilege",
  requiresApproval: true,
  configured: () => true,
  notes: "Shell execution is intentionally not provided by the internal implementation; use a connected dev tool for shell. Every tool is approval-gated.",
  tools: [
    {
      name: "list_files",
      label: "List workspace files",
      description: "List files in the Worker virtual workspace, optionally under a path prefix.",
      sideEffecting: false,
      inputs: [{ name: "prefix", type: "string", required: false, maxLength: 200, description: "Optional path prefix" }],
      async execute(inputs, context) {
        const prefix = optionalWorkspacePrefix(inputs);
        const files = await listWorkspace(context, prefix);
        const result = { files, count: files.length };
        return { output: JSON.stringify(result), source: "internal:file_management/list_files", raw: result };
      },
    },
    {
      name: "read",
      label: "Read workspace file",
      description: "Read a UTF-8 text file from the Worker virtual workspace with offset/limit pagination.",
      sideEffecting: false,
      inputs: [
        { name: "path", type: "string", required: true, maxLength: 240, description: "Workspace file path" },
        { name: "offset", type: "number", required: false, description: "0-based character offset (default 0)" },
        { name: "limit", type: "number", required: false, description: `Characters to return (default ${DEFAULT_READ_LIMIT}, max ${MAX_WORKSPACE_FILE_CHARS})` },
      ],
      async execute(inputs, context) {
        const path = normalizeWorkspacePath(requireString(inputs, "path", { maxLength: 240 }));
        const offset = optionalNumber(inputs, "offset", { integer: true, min: 0, max: MAX_WORKSPACE_FILE_CHARS }) ?? 0;
        const limit = optionalNumber(inputs, "limit", { integer: true, min: 1, max: MAX_WORKSPACE_FILE_CHARS }) ?? DEFAULT_READ_LIMIT;
        const row = await readWorkspaceFile(context, path);
        const totalChars = row.content.length;
        const start = Math.min(offset, totalChars);
        const availableEnd = Math.min(totalChars, start + limit);
        const buildPage = (end: number) => {
          const content = end > start ? row.content.slice(start, end) : "";
          const truncated = end < totalChars;
          const page = {
            path,
            content,
            offset,
            limit,
            totalChars,
            truncated,
            nextOffset: truncated ? end : null,
          };
          return page;
        };
        let end = availableEnd;
        let page = buildPage(end);
        if (JSON.stringify(page).length > MAX_READ_RESPONSE_JSON_CHARS) {
          let low = start;
          let high = availableEnd;
          while (low < high) {
            const mid = Math.ceil((low + high) / 2);
            if (JSON.stringify(buildPage(mid)).length <= MAX_READ_RESPONSE_JSON_CHARS) low = mid;
            else high = mid - 1;
          }
          end = low;
          page = buildPage(end);
        }
        return { output: JSON.stringify(page), source: `internal:file_management/read:${path}`, raw: page };
      },
    },
    {
      name: "write",
      label: "Write workspace file",
      description: "Create or overwrite a text file in the Worker virtual workspace.",
      sideEffecting: true,
      inputs: [
        { name: "path", type: "string", required: true, maxLength: 240, description: "Workspace file path" },
        { name: "content", type: "string", required: true, maxLength: MAX_WORKSPACE_FILE_CHARS, description: `UTF-8 file content (max ${MAX_WORKSPACE_FILE_CHARS} chars)` },
      ],
      async execute(inputs, context) {
        const path = normalizeWorkspacePath(requireString(inputs, "path", { maxLength: 240 }));
        const content = requireString(inputs, "content", { maxLength: MAX_WORKSPACE_FILE_CHARS, trim: false });
        const saved = await writeWorkspaceFile(context, path, content);
        const result = { saved: true, ...saved };
        return { output: JSON.stringify(result), source: "internal:file_management/write", raw: result, trusted: true };
      },
    },
    {
      name: "edit",
      label: "Edit workspace file",
      description: "Replace matching text in an existing workspace file.",
      sideEffecting: true,
      inputs: [
        { name: "path", type: "string", required: true, maxLength: 240, description: "Workspace file path" },
        { name: "find", type: "string", required: true, maxLength: 16_000, description: "Exact text to replace" },
        { name: "replace", type: "string", required: true, maxLength: 16_000, description: "Replacement text" },
      ],
      async execute(inputs, context) {
        const path = normalizeWorkspacePath(requireString(inputs, "path", { maxLength: 240 }));
        const find = requireString(inputs, "find", { maxLength: 16_000, trim: false });
        const replace = optionalString(inputs, "replace", { maxLength: 16_000, trim: false }) ?? "";
        const saved = await editWorkspaceFile(context, path, find, replace);
        const result = { edited: true, ...saved };
        return { output: JSON.stringify(result), source: "internal:file_management/edit", raw: result, trusted: true };
      },
    },
    {
      name: "grep",
      label: "Search workspace files",
      description: "Regex search across workspace files; returns bounded matches.",
      sideEffecting: false,
      inputs: [
        { name: "pattern", type: "string", required: true, maxLength: 200, description: "Regular expression (max 200 chars)" },
        { name: "prefix", type: "string", required: false, maxLength: 200, description: "Optional path prefix" },
      ],
      async execute(inputs, context) {
        const pattern = requireString(inputs, "pattern", { maxLength: 200 });
        if (isPotentiallyUnsafeRegex(pattern)) throw new Error("Grep pattern is too complex.");
        const prefix = optionalWorkspacePrefix(inputs);
        const matches = await grepWorkspace(context, pattern, prefix);
        const result = { matches, count: matches.length };
        return { output: JSON.stringify(result), source: "internal:file_management/grep", raw: result };
      },
    },
    {
      name: "glob",
      label: "Match workspace paths",
      description: "Match workspace file paths by glob pattern (*, **, ?).",
      sideEffecting: false,
      inputs: [
        { name: "pattern", type: "string", required: true, maxLength: 200, description: "Glob pattern" },
        { name: "prefix", type: "string", required: false, maxLength: 200, description: "Optional path prefix" },
      ],
      async execute(inputs, context) {
        const pattern = requireString(inputs, "pattern", { maxLength: 200 });
        const regex = globToRegExp(pattern);
        const prefix = optionalWorkspacePrefix(inputs);
        const files = await listWorkspace(context, prefix);
        const matched = files.filter((file) => regex.test(file.path)).map((file) => file.path);
        const result = { paths: matched, count: matched.length };
        return { output: JSON.stringify(result), source: "internal:file_management/glob", raw: result };
      },
    },
    {
      name: "device_list_files",
      label: "List device sandbox files",
      description: "Queue a sandboxed file listing on the Badboy device.",
      sideEffecting: false,
      inputs: [{ name: "path", type: "string", required: false, maxLength: 240, description: "Optional relative sandbox directory" }],
      async execute(inputs, context) {
        const raw = optionalString(inputs, "path", { maxLength: 240 }) ?? "";
        const path = validateDevicePath(raw, true);
        const result = await dispatchDeviceTool(context, "file_management", "device_list_files", { path });
        return { output: result.output, source: `internal:file_management/device_list_files` };
      },
    },
    {
      name: "device_read_file",
      label: "Read device sandbox file",
      description: "Queue reading a UTF-8 file from the Badboy device sandbox.",
      sideEffecting: false,
      inputs: [
        { name: "path", type: "string", required: true, maxLength: 240, description: "Relative sandbox file path" },
        { name: "max_chars", type: "number", required: false, description: "1-100000 characters (default 20000)" },
      ],
      async execute(inputs, context) {
        const path = validateDevicePath(requireString(inputs, "path", { maxLength: 240 }));
        const maxChars = optionalNumber(inputs, "max_chars", { integer: true, min: 1, max: 100_000 }) ?? 20_000;
        const result = await dispatchDeviceTool(context, "file_management", "device_read_file", { path, max_chars: maxChars });
        return { output: result.output, source: `internal:file_management/device_read_file` };
      },
    },
  ],
};
