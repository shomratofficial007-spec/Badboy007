import assert from 'node:assert/strict';
import test from 'node:test';
import {
  blobToBase64,
  isBrowserRecordingSupported,
  resolveBrowserRecordingFormat,
} from './browserRecording';

test('browser recording reports unsupported when MediaRecorder is missing', () => {
  assert.equal(isBrowserRecordingSupported(undefined), false);
  assert.equal(isBrowserRecordingSupported({ mediaDevices: undefined } as never), false);
});

test('browser recording formats map to Worker transcription containers', () => {
  assert.equal(resolveBrowserRecordingFormat('audio/webm;codecs=opus'), 'webm');
  assert.equal(resolveBrowserRecordingFormat('audio/ogg;codecs=opus'), 'ogg');
  assert.equal(resolveBrowserRecordingFormat('audio/mp4'), 'm4a');
  assert.equal(resolveBrowserRecordingFormat('audio/m4a'), 'm4a');
  assert.equal(resolveBrowserRecordingFormat('audio/wav'), 'wav');
  assert.equal(resolveBrowserRecordingFormat('audio/mpeg'), 'mp3');
  assert.equal(resolveBrowserRecordingFormat(''), 'webm');
});

test('browser recording converts blobs to base64 in chunks', async () => {
  const bytes = new Uint8Array(0x8000 + 3);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = index % 256;
  const blob = new Blob([bytes], { type: 'audio/webm' });
  const encoded = await blobToBase64(blob);
  assert.equal(encoded, Buffer.from(bytes).toString('base64'));
});
