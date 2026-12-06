/**
 * MediaRecorder fallback for browsers that do not implement the Web Speech API
 * (for example Firefox). Chrome/Edge/Safari keep using the recognizer in
 * `voice.ts`; this module is only selected when `isDictationAvailable()` is
 * false on web.
 */

export interface BrowserRecordingResult {
  blob: Blob;
  mimeType: string;
}

export interface BrowserRecordingHandle {
  result: Promise<BrowserRecordingResult>;
  stop: () => void;
}

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/mp4',
] as const;

/** Mirrors the Worker's 6,000,000 base64-character request cap (~4.5 MB). */
export const MAX_BROWSER_RECORDING_BYTES = 4_000_000;

export type BrowserVoiceFallback =
  | 'browser-recording'
  | 'unsupported-browser'
  | 'unsupported-device';

/**
 * Choose the non-Web-Speech voice path. Browser APIs are only valid on web;
 * native devices without a SpeechRecognizer must keep the native error.
 */
export function resolveBrowserVoiceFallback(
  platformOS: string,
  recordingSupported: boolean,
): BrowserVoiceFallback {
  if (platformOS !== 'web') return 'unsupported-device';
  return recordingSupported ? 'browser-recording' : 'unsupported-browser';
}

/** Fail before uploading a clip the Worker is guaranteed to reject. */
export function assertBrowserRecordingSize(byteLength: number): void {
  if (byteLength > MAX_BROWSER_RECORDING_BYTES) {
    throw new Error('রেকর্ডিংটি অনেক বড় হয়েছে। ছোট করে আবার বলুন।');
  }
}

/** A silent recording must not overwrite the draft with an empty transcript. */
export function assertBrowserTranscript(transcript: string): void {
  if (!transcript.trim()) {
    throw new Error('কথা শনাক্ত করা যায়নি। আবার চেষ্টা করুন।');
  }
}

/** True only when the browser can capture microphone audio with MediaRecorder. */
export function isBrowserRecordingSupported(
  nav: Pick<Navigator, 'mediaDevices'> | undefined =
    typeof navigator === 'undefined' ? undefined : navigator,
): boolean {
  return Boolean(nav?.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined';
}

/** Map a recorded MIME type to a container format accepted by the Worker. */
export function resolveBrowserRecordingFormat(mimeType: string): string {
  const normalized = mimeType.trim().toLowerCase();
  if (normalized.includes('ogg')) return 'ogg';
  if (normalized.includes('mp4') || normalized.includes('m4a')) return 'm4a';
  if (normalized.includes('wav')) return 'wav';
  if (normalized.includes('mpeg') || normalized.includes('mp3')) return 'mp3';
  return 'webm';
}

/** Convert a recorded blob to base64 without overflowing fromCharCode. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

/**
 * Start a bounded browser recording. `stop()` ends it early; the hard duration
 * cap prevents a forgotten microphone from recording forever. The returned
 * promise settles once the recorder has stopped and the blob is complete.
 */
export function startBrowserRecording(maxDurationMs = 30_000): BrowserRecordingHandle {
  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let stopRequested = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
  };

  const result = new Promise<BrowserRecordingResult>((resolve, reject) => {
    void (async () => {
      try {
        if (!isBrowserRecordingSupported()) {
          throw new Error('এই ব্রাউজারে অডিও রেকর্ডিং সমর্থিত নয়।');
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const preferred = PREFERRED_MIME_TYPES.find((mime) => MediaRecorder.isTypeSupported(mime));
        recorder = preferred
          ? new MediaRecorder(stream, { mimeType: preferred })
          : new MediaRecorder(stream);
        const chunks: BlobPart[] = [];
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) chunks.push(event.data);
        };
        recorder.onerror = () => {
          cleanup();
          reject(new Error('মাইক্রোফোন থেকে অডিও রেকর্ড করা যায়নি। আবার চেষ্টা করুন।'));
        };
        recorder.onstop = () => {
          const mimeType = recorder?.mimeType || preferred || 'audio/webm';
          const blob = new Blob(chunks, { type: mimeType });
          cleanup();
          if (!blob.size) reject(new Error('কোনো অডিও রেকর্ড হয়নি। আবার চেষ্টা করুন।'));
          else resolve({ blob, mimeType });
        };
        recorder.start(250);
        if (stopRequested) recorder.stop();
        timer = setTimeout(() => {
          if (recorder && recorder.state !== 'inactive') recorder.stop();
        }, maxDurationMs);
      } catch (error) {
        cleanup();
        reject(error);
      }
    })();
  });

  return {
    result,
    stop: () => {
      stopRequested = true;
      if (recorder && recorder.state !== 'inactive') recorder.stop();
    },
  };
}
