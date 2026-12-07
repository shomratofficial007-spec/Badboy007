import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLanguageInstruction } from './languagePolicy';

test('language instruction defaults to the selected locale and allows an explicit switch', () => {
  const instruction = buildLanguageInstruction('en-US');
  assert.match(instruction, /Language preference: en-US/);
  assert.match(instruction, /Reply by default in English/);
  assert.match(instruction, /even if the user writes in another language/);
  assert.match(instruction, /explicitly asks you to reply in a different language/);
  assert.match(instruction, /Never mix multiple languages/);
});

test('language instruction trims whitespace and falls back to bn-BD', () => {
  assert.match(buildLanguageInstruction('  ar-SA  '), /Language preference: ar-SA/);
  assert.match(buildLanguageInstruction('  ar-SA  '), /Reply by default in Arabic/);
  assert.match(buildLanguageInstruction(''), /Language preference: bn-BD/);
  assert.match(buildLanguageInstruction(''), /Reply by default in Bengali \(Bangla\)/);
});
