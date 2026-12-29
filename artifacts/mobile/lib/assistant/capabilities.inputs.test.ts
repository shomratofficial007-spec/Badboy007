/**
 * Pure logic tests for boolean/int64 rules and GET/HEAD approval alignment.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

function isIntegerInputFormat(format: string | undefined): boolean {
  return typeof format === "string" && /^u?int(8|16|32|64)$/.test(format.toLowerCase());
}

function parseBoolean(raw: string, name: string): boolean {
  const lowered = raw.trim().toLowerCase();
  if (lowered === "true" || lowered === "yes" || lowered === "1") return true;
  if (lowered === "false" || lowered === "no" || lowered === "0") return false;
  throw new Error(`Invalid boolean for field "${name}": "${raw}". Use true/false/yes/no/1/0.`);
}

function parseNumber(raw: string, name: string, format?: string): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) throw new Error(`${name} একটি সংখ্যা হতে হবে।`);
  if (isIntegerInputFormat(format)) {
    if (!/^-?\d+$/.test(raw)) {
      throw new Error(`Invalid integer for field "${name}": "${raw}". Use digits only.`);
    }
    if (!Number.isSafeInteger(parsed)) {
      throw new Error(`Integer too large for safe JSON number (${name}). Max ±9007199254740991.`);
    }
  }
  return parsed;
}

function stepsRequireApproval(steps: Array<{ tool: string; args?: Record<string, unknown> }>): boolean {
  return steps.some((step) => {
    const method = typeof step.args?.method === "string" ? step.args.method.toUpperCase() : "GET";
    return (step.tool === "guarded_http_fetch" || step.tool === "read_public_docs") && method !== "GET" && method !== "HEAD";
  });
}

describe("boolean parse", () => {
  for (const raw of ["True", "YES", "1"]) {
    it(`accepts ${raw}`, () => assert.equal(parseBoolean(raw, "enabled"), true));
  }
  for (const raw of ["False", "no", "0"]) {
    it(`accepts ${raw}`, () => assert.equal(parseBoolean(raw, "enabled"), false));
  }
  it("rejects garbage", () => {
    assert.throws(() => parseBoolean("garbage", "enabled"), /Invalid boolean/);
  });
});

describe("int64 parse", () => {
  it("accepts MAX_SAFE_INTEGER", () => {
    assert.equal(parseNumber("9007199254740991", "id", "int64"), 9007199254740991);
  });
  it("rejects oversized", () => {
    assert.throws(() => parseNumber("9007199254740993", "id", "int64"), /Integer too large/);
  });
  it("rejects non-numeric", () => {
    assert.throws(() => parseNumber("abc", "id", "int64"), /Invalid integer|সংখ্যা/);
  });
});

describe("stepsRequireApproval", () => {
  it("GET no approval", () => {
    assert.equal(stepsRequireApproval([{ tool: "guarded_http_fetch", args: { method: "GET" } }]), false);
  });
  it("HEAD no approval", () => {
    assert.equal(stepsRequireApproval([{ tool: "guarded_http_fetch", args: { method: "HEAD" } }]), false);
  });
  it("POST approval", () => {
    assert.equal(stepsRequireApproval([{ tool: "guarded_http_fetch", args: { method: "POST" } }]), true);
  });
});
