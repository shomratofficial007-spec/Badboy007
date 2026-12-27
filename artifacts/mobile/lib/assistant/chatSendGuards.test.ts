import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getChatSendBlockReason, isEmptyChatSend } from './chatSendGuards';

test('empty text without attachments is empty send', () => {
  assert.equal(isEmptyChatSend('   ', 0), true);
  assert.equal(isEmptyChatSend('hi', 0), false);
  assert.equal(isEmptyChatSend('', 1), false);
});

test('busy blocks with Bangla message', () => {
  const reason = getChatSendBlockReason({
    text: 'hello',
    attachmentCount: 0,
    busy: true,
    attachmentBusy: false,
    generationBusy: false,
    onlineAI: true,
    awaitingSongName: false,
    isGeneralMusicRequest: false,
  });
  assert.match(String(reason), /আগের উত্তর/);
});

test('offline blocks ordinary text', () => {
  const reason = getChatSendBlockReason({
    text: 'hello',
    attachmentCount: 0,
    busy: false,
    attachmentBusy: false,
    generationBusy: false,
    onlineAI: false,
    awaitingSongName: false,
    isGeneralMusicRequest: false,
  });
  assert.match(String(reason), /অফলাইন/);
});

test('offline allows general music request path', () => {
  const reason = getChatSendBlockReason({
    text: 'একটা গান শুনাও',
    attachmentCount: 0,
    busy: false,
    attachmentBusy: false,
    generationBusy: false,
    onlineAI: false,
    awaitingSongName: false,
    isGeneralMusicRequest: true,
  });
  assert.equal(reason, null);
});
