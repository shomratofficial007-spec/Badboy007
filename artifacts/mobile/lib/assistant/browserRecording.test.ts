import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_BROWSER_RECORDING_BYTES,
  assertBrowserRecordingSize,
  assertBrowserTranscript,
  blobToBase64,
  isBrowserRecordingSupported,
  resolveBrowserRecordingFormat,
  resolveBrowserVoiceFallback,
  startBrowserRecording,
} from './browserRecording';

test('browser recording reports unsupported when MediaRecorder is missing', () => {
  assert.equal(isBrowserRecordingSupported(undefined), false);
  assert.equal(isBrowserRecordingSupported({ mediaDevices: undefined } as never), false);
});

test('browser voice fallback never selects browser APIs on native', () => {
  // Regression: a native device without SpeechRecognizer must not enter the
  // web MediaRecorder path or show a Chrome/Edge error.
  assert.equal(resolveBrowserVoiceFallback('android', true), 'unsupported-device');
  assert.equal(resolveBrowserVoiceFallback('ios', true), 'unsupported-device');
  assert.equal(resolveBrowserVoiceFallback('web', true), 'browser-recording');
  assert.equal(resolveBrowserVoiceFallback('web', false), 'unsupported-browser');
});

test('browser recording rejects oversized clips and empty transcripts', () => {
  assert.doesNotThrow(() => assertBrowserRecordingSize(1));
  assert.doesNotThrow(() => assertBrowserRecordingSize(MAX_BROWSER_RECORDING_BYTES));
  assert.throws(
    () => assertBrowserRecordingSize(MAX_BROWSER_RECORDING_BYTES + 1),
    /অনেক বড়/,
  );
  assert.doesNotThrow(() => assertBrowserTranscript('হ্যালো'));
  assert.throws(() => assertBrowserTranscript('   '), /শনাক্ত করা যায়নি/);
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

type RecorderOptions = { mimeType?: string };

class FakeMediaRecorder {
  static supported = true;
  static chunks: Uint8Array[] = [];
  static failOnStop = false;
  static isTypeSupported = () => FakeMediaRecorder.supported;

  state: 'inactive' | 'recording' = 'inactive';
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onerror: (() => void) | null = null;
  onstop: (() => void) | null = null;

  constructor(_stream: unknown, options?: RecorderOptions) {
    this.mimeType = options?.mimeType ?? 'audio/webm';
  }

  start() {
    this.state = 'recording';
  }

  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    if (FakeMediaRecorder.failOnStop) {
      this.onerror?.();
      return;
    }
    for (const chunk of FakeMediaRecorder.chunks) {
      this.ondataavailable?.({ data: new Blob([chunk], { type: this.mimeType }) });
    }
    this.onstop?.();
  }
}

function installMediaRecorderMock(chunks: number[][] = [[1, 2, 3]]) {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalRecorder = (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
  const stoppedTracks: string[] = [];
  const stream = {
    getTracks: () => [{ stop: () => stoppedTracks.push('track') }],
  };
  FakeMediaRecorder.chunks = chunks.map((chunk) => new Uint8Array(chunk));
  FakeMediaRecorder.failOnStop = false;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => stream } },
  });
  (globalThis as { MediaRecorder?: unknown }).MediaRecorder = FakeMediaRecorder;
  return {
    stoppedTracks,
    restore: () => {
      if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
      (globalThis as { MediaRecorder?: unknown }).MediaRecorder = originalRecorder;
    },
  };
}

test('browser recording stops on request and releases the microphone', async () => {
  const mockState = installMediaRecorderMock();
  try {
    const handle = startBrowserRecording();
    await new Promise<void>((resolve) => setImmediate(resolve));
    handle.stop();
    const recording = await handle.result;
    assert.equal(recording.mimeType, 'audio/webm;codecs=opus');
    assert.equal(recording.blob.size, 3);
    assert.deepEqual(mockState.stoppedTracks, ['track']);
  } finally {
    mockState.restore();
  }
});

test('browser recording enforces its hard duration cap', async () => {
  const mockState = installMediaRecorderMock();
  try {
    const recording = await startBrowserRecording(5).result;
    assert.ok(recording.blob.size > 0);
    assert.deepEqual(mockState.stoppedTracks, ['track']);
  } finally {
    mockState.restore();
  }
});

test('browser recording rejects when MediaRecorder is unavailable', async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalRecorder = (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } },
  });
  (globalThis as { MediaRecorder?: unknown }).MediaRecorder = undefined;
  try {
    await assert.rejects(startBrowserRecording().result, /অডিও রেকর্ডিং সমর্থিত নয়/);
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    (globalThis as { MediaRecorder?: unknown }).MediaRecorder = originalRecorder;
  }
});

test('browser recording rejects empty audio and recorder errors', async () => {
  const emptyState = installMediaRecorderMock([]);
  try {
    const handle = startBrowserRecording();
    await new Promise<void>((resolve) => setImmediate(resolve));
    handle.stop();
    await assert.rejects(handle.result, /কোনো অডিও রেকর্ড হয়নি/);
  } finally {
    emptyState.restore();
  }

  const errorState = installMediaRecorderMock();
  FakeMediaRecorder.failOnStop = true;
  try {
    const handle = startBrowserRecording();
    await new Promise<void>((resolve) => setImmediate(resolve));
    handle.stop();
    await assert.rejects(handle.result, /অডিও রেকর্ড করা যায়নি/);
  } finally {
    errorState.restore();
  }
});
