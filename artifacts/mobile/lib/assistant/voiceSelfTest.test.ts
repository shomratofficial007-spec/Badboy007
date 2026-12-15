import assert from 'node:assert/strict';
import test from 'node:test';

import {
  describeBanglaVoiceAvailability,
  getVoiceSelfTestSample,
} from './voiceSelfTest';

test('Bangla language reports catalog availability text', () => {
  const msg = describeBanglaVoiceAvailability('bn-BD');
  assert.match(msg, /বাংলা/);
  assert.match(msg, /Test Voice|preset/i);
});

test('non-Bangla language asks to switch', () => {
  const msg = describeBanglaVoiceAvailability('en-US');
  assert.match(msg, /বাংলা নয়/);
});

test('self-test sample is Bangla for bn locales', () => {
  const sample = getVoiceSelfTestSample('bn-BD');
  assert.match(sample.text, /ব্যাডবয়/);
  assert.equal(sample.language, 'bn-BD');
});

test('self-test sample is English otherwise', () => {
  const sample = getVoiceSelfTestSample('en-US');
  assert.match(sample.text, /Badboy/);
  assert.equal(sample.language, 'en-US');
});
