#!/usr/bin/env node
/**
 * Generates functions/api/badboy007Identity.generated.ts from
 * prompts/badboy007-system-prompt.md — the Owner's hardcoded Badboy007
 * identity prompt (protected file: edit only with explicit Owner
 * permission via a draft PR; this script only READS it).
 *
 * Only the identity section is extracted: everything before the first
 * `---` separator. The Permission Rules section after it is meta
 * instructions for repo agents, not model prompt text, and is excluded.
 *
 * CI (required-checks.yml "Identity Prompt Sync") regenerates and fails
 * on drift, so the runtime identity can never silently fall behind the
 * protected source file. Output is deterministic: no timestamps.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'prompts', 'badboy007-system-prompt.md'), 'utf8');

const separatorIndex = source.indexOf('\n---\n');
if (separatorIndex === -1) {
  throw new Error('prompts/badboy007-system-prompt.md: identity section separator (---) not found.');
}
let identity = source.slice(0, separatorIndex).trim();
// Drop the leading markdown title line; the prompt text itself remains.
identity = identity.replace(/^#.*\n+/, '').trim();

if (!identity.includes('Badboy007')) {
  throw new Error('prompts/badboy007-system-prompt.md: extracted identity does not mention Badboy007; refusing to generate.');
}
if (identity.includes('Permission Rules')) {
  throw new Error('prompts/badboy007-system-prompt.md: extraction leaked the agent Permission Rules section into the model prompt.');
}

const output = [
  '// GENERATED from prompts/badboy007-system-prompt.md by scripts/generate-identity-prompt.mjs.',
  '// Do not edit by hand — edit the protected source file (Owner permission + draft PR only) and re-run the script.',
  `export const BADBOY007_IDENTITY_PROMPT = ${JSON.stringify(identity)};`,
  '',
].join('\n');

const target = join(root, 'functions', 'api', 'badboy007Identity.generated.ts');
writeFileSync(target, output);
console.log(`Wrote ${target} (${identity.length} chars from prompts/badboy007-system-prompt.md)`);
