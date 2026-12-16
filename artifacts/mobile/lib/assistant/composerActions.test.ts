import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getComposerPrimaryAction } from './composerActions';

test('an empty or whitespace-only composer offers live voice', () => {
  assert.equal(getComposerPrimaryAction('', 0), 'live-voice');
  assert.equal(getComposerPrimaryAction('  \n  ', 0), 'live-voice');
});

test('text or attachments replace live voice with an explicit send action', () => {
  assert.equal(getComposerPrimaryAction('Hello', 0), 'send');
  assert.equal(getComposerPrimaryAction('', 1), 'send');
  assert.equal(getComposerPrimaryAction('Hello', 2), 'send');
});

test('a busy generation exposes stop even when the draft is empty', () => {
  assert.equal(getComposerPrimaryAction('', 0, true), 'stop');
  assert.equal(getComposerPrimaryAction('Hello', 0, true), 'stop');
});
