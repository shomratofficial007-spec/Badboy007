/**
 * Pure helpers for opt-in Screen Monitoring (user-started sessions with a
 * user-set duration window and capture interval). Native capture/throttle
 * decisions live in ScreenMonitoringPolicy.kt; this module owns the option
 * lists, input clamping, and the bounded text built for Chat.
 */

import {
  CHAT_DRAFT_MAX_LENGTH,
  normalizeVisibleScreenText,
  SCREEN_CONTEXT_PROMPT_PREFIX,
} from './screenContextCore';

export const SCREEN_MONITORING_DURATION_OPTIONS_MIN = [1, 5, 15, 30, 60] as const;
export const SCREEN_MONITORING_INTERVAL_OPTIONS_SEC = [30, 60, 120, 300] as const;
export const SCREEN_MONITORING_MIN_DURATION_MIN = 1;
export const SCREEN_MONITORING_MAX_DURATION_MIN = 240;
export const SCREEN_MONITORING_MIN_INTERVAL_SEC = 15;
export const SCREEN_MONITORING_MAX_INTERVAL_SEC = 600;
/**
 * Chat-budgeted monitoring context length. The text built here is forwarded
 * to Chat as screen context, where buildScreenContextDraft prepends
 * SCREEN_CONTEXT_PROMPT_PREFIX and caps the whole draft at
 * CHAT_DRAFT_MAX_LENGTH, keeping only the beginning. Budgeting monitoring to
 * the remaining draft space (prompt prefix already subtracted) guarantees the
 * newest captures — selected first, displayed chronologically — are not
 * truncated away at the tail by Chat. buildMonitoringContextText normalizes
 * each capture before measuring, so the budget is spent on the post-redaction
 * text Chat will actually receive (redaction can expand short values, e.g. a
 * 10-digit number becomes "[phone/account number]"); the only normalization
 * Chat still applies afterwards is cross-capture duplicate-line removal,
 * which can only shrink the text further.
 */
export const SCREEN_MONITORING_CONTEXT_MAX_LENGTH =
  CHAT_DRAFT_MAX_LENGTH - SCREEN_CONTEXT_PROMPT_PREFIX.length;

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

/**
 * Builds the bounded context text sent to Chat from stored captures. Keeps the
 * newest captures that fit within maxLength (by default the Chat draft budget,
 * SCREEN_MONITORING_CONTEXT_MAX_LENGTH), drops consecutive duplicates, and
 * displays the kept captures chronologically. A single newest capture that
 * alone exceeds the budget is clipped to fit instead of being dropped, so the
 * latest screen state always survives. Empty/blank captures produce an empty
 * string.
 */
export function buildMonitoringContextText(
  captures: readonly ScreenMonitoringCapture[],
  maxLength = SCREEN_MONITORING_CONTEXT_MAX_LENGTH,
): string {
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
  if (!usable.length || maxLength <= 0) return '';

  const header = 'Screen Monitoring-এ ধরা স্ক্রিনের লেখা (সময় অনুযায়ী):';
  const blocks: string[] = [];
  let used = header.length;
  // Newest first so the freshest screen state survives truncation.
  for (let index = usable.length - 1; index >= 0; index -= 1) {
    const capture = usable[index];
    const timestamp = `[${formatCaptureTime(capture.capturedAtMs)}]\n`;
    const block = `${timestamp}${capture.text}`;
    if (used + block.length + 2 > maxLength) {
      // Clip a single oversized newest capture to the remaining budget
      // (header + separator + timestamp overhead included) rather than
      // dropping the latest screen state entirely. Older captures that do
      // not fit whole are dropped, never partially kept.
      if (!blocks.length) {
        const availableText = maxLength - used - 2 - timestamp.length;
        if (availableText > 0) {
          const clipped = `${timestamp}${capture.text.slice(0, availableText)}`;
          blocks.unshift(clipped);
          used += clipped.length + 2;
        }
      }
      break;
    }
    blocks.unshift(block);
    used += block.length + 2;
  }
  if (!blocks.length) return '';
  return `${header}\n\n${blocks.join('\n\n')}`.slice(0, maxLength);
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
