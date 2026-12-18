import assert from 'node:assert/strict';
import { test } from 'node:test';

import { evaluateTerminalCapability, formatRamLabel } from './terminalEnginePolicy';
import { appendTerminalLog, redactTerminalText } from './terminalLog';

test('capable Android device reports ready with OS and RAM labels', () => {
  const result = evaluateTerminalCapability({
    platformOS: 'android',
    apiLevel: 35,
    osVersion: '15',
    totalRamBytes: 8 * 1024 * 1024 * 1024,
    nativeAvailable: true,
  });
  assert.equal(result.supported, true);
  assert.equal(result.statusLabel, 'রেডি');
  assert.deepEqual(result.reasons, []);
  assert.equal(result.osLabel, 'Android 15');
  assert.equal(result.ramLabel, '8 GB');
});

test('old Android, low RAM, missing data and missing native library are unsupported with reasons', () => {
  const old = evaluateTerminalCapability({
    platformOS: 'android', apiLevel: 23, totalRamBytes: 1024 * 1024 * 1024, nativeAvailable: true,
  });
  assert.equal(old.supported, false);
  assert.equal(old.statusLabel, 'আনসাপোর্টেড');
  assert.ok(old.reasons.length >= 2);

  const unknown = evaluateTerminalCapability({
    platformOS: 'android', apiLevel: null, totalRamBytes: null, nativeAvailable: false,
  });
  assert.equal(unknown.supported, false);
  assert.equal(unknown.osLabel, 'অজানা');
  assert.equal(unknown.ramLabel, 'অজানা');
  assert.ok(unknown.reasons.length >= 3);

  const web = evaluateTerminalCapability({
    platformOS: 'web', apiLevel: null, totalRamBytes: null, nativeAvailable: false,
  });
  assert.equal(web.supported, false);
});

test('ram formatting handles gb and mb', () => {
  assert.equal(formatRamLabel(6 * 1024 * 1024 * 1024), '6 GB');
  assert.equal(formatRamLabel(512 * 1024 * 1024), '512 MB');
  assert.equal(formatRamLabel(null), 'অজানা');
});

test('terminal log redacts secrets, splits lines and stays bounded', () => {
  const redacted = redactTerminalText('Authorization: Bearer secret-token-123\nx-badboy-terminal-token: abc123');
  assert.equal(redacted.includes('secret-token-123'), false);
  assert.equal(redacted.includes('abc123'), false);
  assert.ok(redacted.includes('[REDACTED]'));

  const tokenRedacted = redactTerminalText(
    'ghp_abcdefghijklmnopqrstuvwxyz0123456789\npassword: hunter2\nsk-abcdefghijklmnopqrstuvwx',
  );
  assert.equal(tokenRedacted.includes('ghp_abcdefghijklmnopqrstuvwxyz0123456789'), false);
  assert.equal(tokenRedacted.includes('hunter2'), false);
  assert.equal(tokenRedacted.includes('sk-abcdefghijklmnopqrstuvwx'), false);

  let entries = appendTerminalLog([], 'line one\nline two');
  assert.equal(entries.length, 2);
  entries = appendTerminalLog(entries, 'third', '2026-01-01T00:00:00.000Z', 2);
  assert.equal(entries.length, 2);
  assert.equal(entries[1].text, 'third');
  const live = appendTerminalLog([], '> npm test\n> 3 passed');
  assert.deepEqual(live.map((entry) => entry.text), ['> npm test', '> 3 passed']);
});
