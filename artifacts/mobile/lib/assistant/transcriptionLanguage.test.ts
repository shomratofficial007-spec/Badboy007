import assert from 'node:assert/strict';
import test from 'node:test';
import { getTranscriptionLanguageCode } from './transcriptionLanguage';

test('transcription language uses the selected locale base language', () => {
  assert.equal(getTranscriptionLanguageCode('bn-BD'), 'bn');
  assert.equal(getTranscriptionLanguageCode('bn-IN'), 'bn');
  assert.equal(getTranscriptionLanguageCode('en-US'), 'en');
  assert.equal(getTranscriptionLanguageCode('hi-IN'), 'hi');
  assert.equal(getTranscriptionLanguageCode('ur_PK'), 'ur');
  assert.equal(getTranscriptionLanguageCode('fr-FR'), 'fr');
});

test('transcription language trims and normalizes case', () => {
  assert.equal(getTranscriptionLanguageCode('  BN-bd '), 'bn');
  assert.equal(getTranscriptionLanguageCode(' EN '), 'en');
});

test('blank or non ISO-639-1 bases enable provider auto-detection', () => {
  assert.equal(getTranscriptionLanguageCode(''), '');
  assert.equal(getTranscriptionLanguageCode('unknown-locale'), '');
  assert.equal(getTranscriptionLanguageCode('123-US'), '');
  // Three-letter bases such as Cantonese must not be coerced to English.
  assert.equal(getTranscriptionLanguageCode('yue-Hant-HK'), '');
  assert.equal(getTranscriptionLanguageCode('fil-PH'), '');
});
