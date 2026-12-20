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
 *
 * Mandatory content guards (Owner mandate 2026-12-20):
 * The identity MUST contain these anchors. If any is missing, generation
 * fails and Identity Prompt Sync CI blocks merge to main. Future feature
 * work cannot silently remove or weaken these rules.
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

// Mandatory permanent anchors — any future change that removes these will fail CI.
export const REQUIRED_IDENTITY_ANCHORS = [
  { key: 'Badboy007', label: 'AI name Badboy007' },
  { key: 'Shomrat', label: 'Owner name Shomrat' },
  { key: 'বন্ধু', label: 'mandatory বন্ধু addressing rule for Owner' },
  { key: 'মনগড়া', label: 'hard rule against fabricated speech' },
  { key: 'প্রতারণামূলক', label: 'hard rule against deceptive speech' },
];

export function validateIdentity(identity) {
  for (const anchor of REQUIRED_IDENTITY_ANCHORS) {
    if (!identity.includes(anchor.key)) {
      throw new Error(
        `prompts/badboy007-system-prompt.md: mandatory identity rule missing (${anchor.label}). ` +
        `This is a permanent Owner rule. Restore it before regenerating. CI will block merge.`,
      );
    }
  }
}

validateIdentity(identity);

const output = [
  '// GENERATED from prompts/badboy007-system-prompt.md by scripts/generate-identity-prompt.mjs.',
  '// Do not edit by hand — edit the protected source file (Owner permission + draft PR only) and re-run the script.',
  `export const BADBOY007_IDENTITY_PROMPT = ${JSON.stringify(identity)};`,
  '',
].join('\n');

const target = join(root, 'functions', 'api', 'badboy007Identity.generated.ts');
writeFileSync(target, output);
console.log(`Wrote ${target} (${identity.length} chars from prompts/badboy007-system-prompt.md)`);
