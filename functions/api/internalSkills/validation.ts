import { DEFAULT_STRING_INPUT_MAX_CHARS } from "./limits.ts";
import type { InternalSkillInput, InternalSkillToolDefinition } from "./types.ts";

export const MAX_STRING_INPUT = DEFAULT_STRING_INPUT_MAX_CHARS;
const MAX_INPUT_KEYS = 16;

export function assertMaxInputKeys(inputs: Record<string, unknown>): void {
  if (Object.keys(inputs).length > MAX_INPUT_KEYS) {
    throw new Error(`Internal skill input accepts at most ${MAX_INPUT_KEYS} fields.`);
  }
}

export function validateToolInputs(
  tool: InternalSkillToolDefinition,
  inputs: Record<string, unknown>,
): void {
  if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) {
    throw new Error("Internal skill inputs must be a JSON object.");
  }
  assertMaxInputKeys(inputs);
  const declared = new Map(tool.inputs.map((input) => [input.name, input]));
  for (const key of Object.keys(inputs)) {
    if (!declared.has(key)) {
      throw new Error(`Unknown input: ${key}`);
    }
  }
  for (const input of tool.inputs) {
    const value = inputs[input.name];
    if (value === undefined || value === null) {
      if (input.required) throw new Error(`Missing required input: ${input.name}`);
      continue;
    }
    validateValue(input, value);
  }
}

function validateValue(input: InternalSkillInput, value: unknown): void {
  if (input.type === "string") {
    if (typeof value !== "string") throw new Error(`Input ${input.name} must be a string.`);
    const limit = input.maxLength ?? MAX_STRING_INPUT;
    if (value.length > limit) {
      throw new Error(`Input ${input.name} must be ${limit} characters or fewer.`);
    }
    return;
  }
  if (input.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error(`Input ${input.name} must be a finite number.`);
    }
    return;
  }
  if (typeof value !== "boolean") throw new Error(`Input ${input.name} must be a boolean.`);
}

export function requireString(
  inputs: Record<string, unknown>,
  name: string,
  options: { maxLength?: number; pattern?: RegExp; trim?: boolean } = {},
): string {
  const raw = inputs[name];
  if (typeof raw !== "string") throw new Error(`Input ${name} must be a string.`);
  const value = options.trim === false ? raw : raw.trim();
  if (!value) throw new Error(`Input ${name} is required.`);
  if (options.maxLength !== undefined && value.length > options.maxLength) {
    throw new Error(`Input ${name} must be ${options.maxLength} characters or fewer.`);
  }
  if (options.pattern && !options.pattern.test(value)) {
    throw new Error(`Input ${name} has an invalid format.`);
  }
  return value;
}

export function optionalString(
  inputs: Record<string, unknown>,
  name: string,
  options: { maxLength?: number; pattern?: RegExp; trim?: boolean } = {},
): string | undefined {
  const raw = inputs[name];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") throw new Error(`Input ${name} must be a string.`);
  const value = options.trim === false ? raw : raw.trim();
  if (!value) return undefined;
  if (options.maxLength !== undefined && value.length > options.maxLength) {
    throw new Error(`Input ${name} must be ${options.maxLength} characters or fewer.`);
  }
  if (options.pattern && !options.pattern.test(value)) {
    throw new Error(`Input ${name} has an invalid format.`);
  }
  return value;
}

export function optionalNumber(
  inputs: Record<string, unknown>,
  name: string,
  options: { integer?: boolean; min?: number; max?: number } = {},
): number | undefined {
  const raw = inputs[name];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new Error(`Input ${name} must be a finite number.`);
  }
  if (options.integer && !Number.isInteger(raw)) throw new Error(`Input ${name} must be an integer.`);
  if (options.min !== undefined && raw < options.min) throw new Error(`Input ${name} is below the minimum.`);
  if (options.max !== undefined && raw > options.max) throw new Error(`Input ${name} exceeds the maximum.`);
  return raw;
}

export function optionalBoolean(
  inputs: Record<string, unknown>,
  name: string,
): boolean | undefined {
  const raw = inputs[name];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "boolean") throw new Error(`Input ${name} must be a boolean.`);
  return raw;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
