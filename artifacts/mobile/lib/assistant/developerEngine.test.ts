import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveDeveloperEngine } from './developerEngine';

test('Native engine is available without Copilot', () => {
  const result = resolveDeveloperEngine('native', false);
  assert.equal(result.status, 'ready');
  assert.equal(result.activeEngine, 'native');
});

test('legacy Copilot selection resolves to Badboy Native (the only engine)', () => {
  const result = resolveDeveloperEngine('copilot', false);
  assert.equal(result.status, 'ready');
  assert.equal(result.activeEngine, 'native');
  assert.match(result.reason ?? '', /Badboy Native/);
});

test('legacy Auto selection resolves directly to Badboy Native without a fallback engine', () => {
  const result = resolveDeveloperEngine('auto', false);
  assert.equal(result.status, 'ready');
  assert.equal(result.activeEngine, 'native');
  assert.match(result.reason ?? '', /Task prompt ও context অক্ষত/);
});

test('runtime availability flag never selects a non-native engine', () => {
  const result = resolveDeveloperEngine('auto', true);
  assert.equal(result.status, 'ready');
  assert.equal(result.activeEngine, 'native');
});
