/**
 * Pure helpers for opt-in Screen Monitoring (user-started sessions with a
 * user-set duration window and capture interval). Native capture/throttle
 * decisions live in ScreenMonitoringPolicy.kt; this module owns the option
 * lists, input clamping, and the bounded text built for Chat.
 */

import {
  computeScreenContextBudget,
  normalizeVisibleScreenText,
} from './screenContextCore';

export const SCREEN_MONITORING_DURATION_OPTIONS_MIN = [1, 5, 15, 30, 60] as const;
export const SCREEN_MONITORING_INTERVAL_OPTIONS_SEC = [30, 60, 120, 300] as const;
export const SCREEN_MONITORING_MIN_DURATION_MIN = 1;
export const SCREEN_MONITORING_MAX_DURATION_MIN = 240;
export const SCREEN_MONITORING_MIN_INTERVAL_SEC = 15;
export const SCREEN_MONITORING_MAX_INTERVAL_SEC = 600;
/**
 * Chat-budgeted monitoring context length, from the single centralized
 * budget in screenContextCore (draft limit minus the prompt prefix measured
 * at runtime). The text built here is forwarded to Chat as screen context,
 * where buildScreenContextDraft prepends that prefix and caps the whole
 * draft; budgeting monitoring to the remaining space guarantees the newest
 * captures — selected first, displayed chronologically — are not truncated
 * away at the tail by Chat. buildMonitoringContextText normalizes each
 * capture before measuring, so the budget is spent on the post-redaction
 * text Chat will actually receive (redaction can expand short values, e.g. a
 * 10-digit number becomes "[phone/account number]"); the only normalization
 * Chat still applies afterwards is cross-capture duplicate-line removal,
 * which can only shrink the text further. The monitoring header, per-capture
 * timestamp and separators are charged inside the builder's own accounting.
 */
export const SCREEN_MONITORING_CONTEXT_MAX_LENGTH = computeScreenContextBudget();

export type ScreenMonitoringCapture = {
  capturedAtMs: number;
  text: string;
};

export type ScreenMonitoringStatus = {
  active: boolean;
  intervalSec: number;
  endsAtMs: number;
  remainingMs: number;
  captureCount: number;
};

export function clampMonitoringDurationMin(value: number): number {
  if (!Number.isFinite(value)) return SCREEN_MONITORING_MIN_DURATION_MIN;
  return Math.min(
    SCREEN_MONITORING_MAX_DURATION_MIN,
    Math.max(SCREEN_MONITORING_MIN_DURATION_MIN, Math.round(value)),
  );
}

export function clampMonitoringIntervalSec(value: number): number {
  if (!Number.isFinite(value)) return SCREEN_MONITORING_MIN_INTERVAL_SEC;
  return Math.min(
    SCREEN_MONITORING_MAX_INTERVAL_SEC,
    Math.max(SCREEN_MONITORING_MIN_INTERVAL_SEC, Math.round(value)),
  );
}

/** Local HH:MM:SS label for a capture timestamp (deterministic format). */
export function formatCaptureTime(capturedAtMs: number): string {
  const date = new Date(capturedAtMs);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export type MonitoringContextBuildOptions = {
  /**
   * Length already reserved in the Chat draft (e.g. the user's own typed
   * message plus separators when several sources share one draft). The
   * monitoring text is then limited to the centralized Chat budget minus
   * this reservation.
   */
  reservedLength?: number;
};

export type MonitoringContextBuildResult = {
  text: string;
  /** Captures that made it into the text (a clipped newest capture counts). */
  keptCount: number;
  /** Usable captures left out because they did not fit whole. */
  droppedCount: number;
  /** Usable captures after blank/consecutive-duplicate removal. */
  totalUsableCount: number;
  /** True when the single newest capture was tail-clipped to fit. */
  clipped: boolean;
};

/**
 * Builds the bounded context text sent to Chat from stored captures. Keeps the
 * newest captures that fit the effective limit (the smaller of maxLength and
 * the centralized Chat budget, minus any reservedLength), drops consecutive
 * duplicates, and displays the kept captures chronologically. A single newest
 * capture that alone exceeds the limit is tail-clipped (its last lines kept)
 * instead of being dropped, so the latest screen state always survives;
 * older captures are kept whole or dropped, never partially kept.
 * Empty/blank captures produce an empty string.
 */
export function buildMonitoringContextTextDetailed(
  captures: readonly ScreenMonitoringCapture[],
  maxLength = SCREEN_MONITORING_CONTEXT_MAX_LENGTH,
  options?: MonitoringContextBuildOptions,
): MonitoringContextBuildResult {
  const usable: ScreenMonitoringCapture[] = [];
  for (const capture of captures) {
    // Normalize before measuring: Chat re-normalizes on receipt, and
    // redaction can expand raw text, so raw lengths are not the budget cost.
    const text = normalizeVisibleScreenText(`${capture?.text ?? ''}`);
    if (!text) continue;
    const previous = usable[usable.length - 1];
    if (previous && previous.text === text) continue;
    usable.push({ capturedAtMs: capture.capturedAtMs, text });
  }
  const requested = Number.isFinite(maxLength) ? maxLength : SCREEN_MONITORING_CONTEXT_MAX_LENGTH;
  const limit = Math.min(requested, computeScreenContextBudget(options?.reservedLength ?? 0));
  const empty: MonitoringContextBuildResult = {
    text: '',
    keptCount: 0,
    droppedCount: usable.length,
    totalUsableCount: usable.length,
    clipped: false,
  };
  if (!usable.length || limit <= 0) return empty;

  const header = 'Screen Monitoring-এ ধরা স্ক্রিনের লেখা (সময় অনুযায়ী):';
  const blocks: string[] = [];
  let used = header.length;
  let clipped = false;
  // Newest first so the freshest screen state survives truncation.
  for (let index = usable.length - 1; index >= 0; index -= 1) {
    const capture = usable[index];
    const timestamp = `[${formatCaptureTime(capture.capturedAtMs)}]\n`;
    const block = `${timestamp}${capture.text}`;
    if (used + block.length + 2 > limit) {
      // Tail-clip a single oversized newest capture to the remaining budget
      // (header + separator + timestamp overhead included), keeping its last
      // lines, rather than dropping the latest screen state entirely.
      // Older captures that do not fit whole are dropped, never partially kept.
      if (!blocks.length) {
        const availableText = limit - used - 2 - timestamp.length;
        if (availableText > 0) {
          const clippedBlock = `${timestamp}${capture.text.slice(capture.text.length - availableText)}`;
          blocks.unshift(clippedBlock);
          used += clippedBlock.length + 2;
          clipped = true;
        }
      }
      break;
    }
    blocks.unshift(block);
    used += block.length + 2;
  }
  if (!blocks.length) return empty;
  return {
    text: `${header}\n\n${blocks.join('\n\n')}`.slice(0, limit),
    keptCount: blocks.length,
    droppedCount: usable.length - blocks.length,
    totalUsableCount: usable.length,
    clipped,
  };
}

export function buildMonitoringContextText(
  captures: readonly ScreenMonitoringCapture[],
  maxLength = SCREEN_MONITORING_CONTEXT_MAX_LENGTH,
  options?: MonitoringContextBuildOptions,
): string {
  return buildMonitoringContextTextDetailed(captures, maxLength, options).text;
}

/** Remaining session time as m:ss (or h:mm:ss past an hour), floored at 0:00. */
export function formatMonitoringRemaining(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1_000));
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (part: number) => String(part).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}
