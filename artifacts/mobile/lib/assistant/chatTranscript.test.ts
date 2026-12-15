import assert from 'node:assert/strict';
import test from 'node:test';
import { buildConversationTranscript } from './chatTranscript';

test('conversation transcript uses real blank lines between turns', () => {
  const transcript = buildConversationTranscript([
    { id: '1', role: 'user', content: 'প্রশ্ন', createdAt: 'now' },
    { id: '2', role: 'assistant', content: 'উত্তর', createdAt: 'now' },
  ]);

  assert.equal(transcript, 'আপনি: প্রশ্ন\n\nBadboy AI: উত্তর');
  assert.equal(transcript.includes('\\n'), false);
});
