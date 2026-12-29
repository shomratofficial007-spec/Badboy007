/**
 * Shared pure helpers for capability run-form input parsing and step approval.
 * Kept free of React Native / Expo imports so node:test can load them.
 */
export function isIntegerInputFormat(format: string | undefined): boolean {
  return typeof format === "string" && /^u?int(8|16|32|64)$/.test(format.toLowerCase());
}

/** Parse a form boolean; throws on unknown spellings (never silent false). */
export function parseCapabilityBoolean(raw: string, fieldName: string): boolean {
  const lowered = raw.trim().toLowerCase();
  if (lowered === "true" || lowered === "yes" || lowered === "1") return true;
  if (lowered === "false" || lowered === "no" || lowered === "0") return false;
  throw new Error(
    `Invalid boolean for field "${fieldName}": "${raw}". Use true/false/yes/no/1/0.`,
  );
}

/** Parse a form number; rejects unsafe int64 rounding. */
export function parseCapabilityNumber(raw: string, fieldName: string, format?: string): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) throw new Error(`${fieldName} একটি সংখ্যা হতে হবে।`);
  if (isIntegerInputFormat(format)) {
    if (!/^-?\d+$/.test(raw)) {
      throw new Error(`Invalid integer for field "${fieldName}": "${raw}". Use digits only.`);
    }
    if (!Number.isSafeInteger(parsed)) {
      throw new Error(
        `Integer too large for safe JSON number (${fieldName}). Max ±9007199254740991.`,
      );
    }
  }
  return parsed;
}

export function guardedHttpStepRequiresApproval(tool: string, methodRaw: unknown): boolean {
  if (tool !== "guarded_http_fetch" && tool !== "read_public_docs") return false;
  const method = typeof methodRaw === "string" ? methodRaw.toUpperCase() : "GET";
  return method !== "GET" && method !== "HEAD";
}
