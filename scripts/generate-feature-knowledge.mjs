#!/usr/bin/env node
/**
 * Generates functions/api/featureKnowledge.generated.ts from
 * docs/AI-SUMMARY.md so Badboy's own system prompt always reflects the
 * current feature set (Owner mandate, 2026-12-14: the model must know
 * every existing feature and auto-learn new ones).
 *
 * Source of truth: docs/AI-SUMMARY.md (edit THAT, then re-run this script).
 * CI (required-checks.yml "Feature Knowledge Sync") re-runs this script
 * and fails if the generated file differs, so the two can never drift.
 * Output is deterministic: no timestamps, stable formatting.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Normalize CRLF/CR to LF so the generated file is byte-identical on
// Windows and Linux checkouts (Feature Knowledge Sync compares the file).
const summary = readFileSync(join(root, 'docs', 'AI-SUMMARY.md'), 'utf8')
  .replace(/\r\n?/g, '\n')
  .trim();
if (!summary) {
  throw new Error('docs/AI-SUMMARY.md is empty; refusing to generate an empty knowledge summary.');
}

const output = [
  '// GENERATED from docs/AI-SUMMARY.md by scripts/generate-feature-knowledge.mjs.',
  '// Do not edit by hand — edit docs/AI-SUMMARY.md and re-run the script.',
  `export const FEATURE_KNOWLEDGE_SUMMARY = ${JSON.stringify(summary)};`,
  '',
].join('\n');

const target = join(root, 'functions', 'api', 'featureKnowledge.generated.ts');
writeFileSync(target, output);
console.log(`Wrote ${target} (${summary.length} chars from docs/AI-SUMMARY.md)`);
