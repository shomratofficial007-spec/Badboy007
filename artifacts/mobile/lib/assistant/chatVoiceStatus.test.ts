import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getChatHeaderStatusColor,
  getChatHeaderStatusText,
  getFloatingVoiceStatusText,
} from './chatVoiceStatus';

const colors = { primary: '#0ff', destructive: '#f00', secondaryForeground: '#ccc' };

test('header status prioritizes listening over offline mode', () => {
  const text = getChatHeaderStatusText({
    transcribing: false,
    listening: true,
    wakeDetected: false,
    speakingMessageId: null,
    busy: false,
    chainProviderLabel: null,
    voiceSessionMode: null,
    onlineAI: false,
  });
  assert.equal(text, 'শুনছি…');
});

test('header status shows provider while thinking', () => {
  const text = getChatHeaderStatusText({
    transcribing: false,
    listening: false,
    wakeDetected: false,
    speakingMessageId: null,
    busy: true,
    chainProviderLabel: 'Groq',
    voiceSessionMode: null,
    onlineAI: true,
  });
  assert.match(text, /Groq/);
});

test('floating status includes partial transcript while listening', () => {
  const text = getFloatingVoiceStatusText({
    voiceStandbyOffline: false,
    wakeWordEnabled: true,
    voiceInputEnabled: true,
    voiceProcessingConsent: true,
    wakeWordReady: true,
    transcribing: false,
    listening: true,
    liveTranscript: 'হ্যালো',
    speakingMessageId: null,
    speakingText: '',
    busy: false,
    voiceSessionMode: 'live',
  });
  assert.equal(text, 'শুনছি: হ্যালো');
});

test('header color is primary while speaking', () => {
  const color = getChatHeaderStatusColor({
    listening: false,
    transcribing: false,
    speakingMessageId: 'm1',
    busy: false,
    voiceSessionMode: null,
    onlineAI: true,
  }, colors);
  assert.equal(color, colors.primary);
});
