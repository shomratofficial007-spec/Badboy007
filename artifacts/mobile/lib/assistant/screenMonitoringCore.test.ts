import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildMonitoringContextText,
  buildMonitoringContextTextDetailed,
  clampMonitoringDurationMin,
  clampMonitoringIntervalSec,
  formatCaptureTime,
  formatMonitoringRemaining,
  SCREEN_MONITORING_CONTEXT_MAX_LENGTH,
} from './screenMonitoringCore';
import {
  buildScreenContextDraft,
  CHAT_DRAFT_MAX_LENGTH,
  computeScreenContextBudget,
  SCREEN_CONTEXT_PROMPT_PREFIX,
} from './screenContextCore';

test('clamps user-set monitoring duration and interval to safe bounds', () => {
  assert.equal(clampMonitoringDurationMin(0), 1);
  assert.equal(clampMonitoringDurationMin(5), 5);
  assert.equal(clampMonitoringDurationMin(9999), 240);
  assert.equal(clampMonitoringDurationMin(Number.NaN), 1);
  assert.equal(clampMonitoringIntervalSec(1), 15);
  assert.equal(clampMonitoringIntervalSec(60), 60);
  assert.equal(clampMonitoringIntervalSec(9999), 600);
  assert.equal(clampMonitoringIntervalSec(Number.NaN), 15);
});

test('buildMonitoringContextText timestamps captures and drops consecutive duplicates', () => {
  const t1 = new Date(2026, 11, 14, 9, 5, 3).getTime();
  const t2 = new Date(2026, 11, 14, 9, 6, 3).getTime();
  const text = buildMonitoringContextText([
    { capturedAtMs: t1, text: 'Order #1\nShipped' },
    { capturedAtMs: t1 + 30_000, text: 'Order #1\nShipped' },
    { capturedAtMs: t2, text: 'Order #1\nDelivered' },
    { capturedAtMs: t2 + 1_000, text: '   ' },
  ]);
  assert.ok(text.startsWith('Screen Monitoring-এ ধরা স্ক্রিনের লেখা'));
  assert.ok(text.includes('[09:05:03]\nOrder #1\nShipped'));
  assert.ok(text.includes('[09:06:03]\nOrder #1\nDelivered'));
  assert.equal(text.match(/Order #1\nShipped/g)?.length, 1);
});

test('buildMonitoringContextText respects maxLength, keeping newest captures', () => {
  const captures = Array.from({ length: 20 }, (_, index) => ({
    capturedAtMs: index * 60_000,
    text: `Screen ${index} ${'x'.repeat(200)}`,
  }));
  const text = buildMonitoringContextText(captures, 1_000);
  assert.ok(text.length <= 1_000);
  assert.ok(text.includes('Screen 19'));
  assert.ok(!text.includes('Screen 0 '));
});

/** Distinct-line capture (~1,800 chars) whose lines survive Chat normalization. */
function distinctLineCapture(label: string, lines = 37): string {
  return Array.from({ length: lines }, (_, index) =>
    `${label}-l${String(index).padStart(2, '0')}-${'x'.repeat(40)}`).join('\n');
}

test('monitoring budget fits the Chat draft including the prompt prefix', () => {
  assert.equal(SCREEN_MONITORING_CONTEXT_MAX_LENGTH, computeScreenContextBudget());
  assert.equal(
    SCREEN_MONITORING_CONTEXT_MAX_LENGTH,
    CHAT_DRAFT_MAX_LENGTH - SCREEN_CONTEXT_PROMPT_PREFIX.length,
  );
});

test('full transfer to Chat keeps the newest capture intact at the tail', () => {
  const t = new Date(2026, 11, 14, 9, 5, 3).getTime();
  // Three distinct ~1,800-char captures: all fit a 12,000 budget, but only
  // the newest two fit the 4,000-char Chat draft. Chat keeps the beginning,
  // so the monitoring text must already drop the oldest capture.
  const captures = [0, 1, 2].map((index) => ({
    capturedAtMs: t + index * 60_000,
    text: distinctLineCapture(`c${index}`),
  }));
  for (const capture of captures) assert.ok(capture.text.length > 1_700 && capture.text.length < 1_900);

  const monitoringText = buildMonitoringContextText(captures);
  assert.ok(monitoringText.length <= SCREEN_MONITORING_CONTEXT_MAX_LENGTH);
  assert.ok(!monitoringText.includes('c0-l00-'));

  // Real pipeline: Settings sends with keep:'tail' (see settings.tsx handler).
  const draft = buildScreenContextDraft(monitoringText, CHAT_DRAFT_MAX_LENGTH, { keep: 'tail' });
  assert.ok(draft.length <= CHAT_DRAFT_MAX_LENGTH);
  assert.ok(draft.startsWith(SCREEN_CONTEXT_PROMPT_PREFIX));
  // Middle capture present, newest capture present through its last line.
  assert.ok(draft.includes('c1-l00-'));
  assert.ok(draft.includes('c2-l00-'));
  assert.ok(draft.includes('c2-l36-'));
});

test('a single oversized newest capture is tail-clipped to the Chat budget, not dropped', () => {
  const t = new Date(2026, 11, 14, 9, 5, 3).getTime();
  // ~4,223 chars: over the Chat budget but under the 4,500 normalize cap, so
  // the whole capture reaches the clipper and its last lines can be kept.
  const newest = distinctLineCapture('c9', 88);
  assert.ok(newest.length > SCREEN_MONITORING_CONTEXT_MAX_LENGTH && newest.length < 4_500);
  const text = buildMonitoringContextText([
    { capturedAtMs: t, text: distinctLineCapture('old', 37) },
    { capturedAtMs: t + 60_000, text: newest },
  ]);
  assert.ok(text.length > 0);
  assert.ok(text.length <= SCREEN_MONITORING_CONTEXT_MAX_LENGTH);
  assert.ok(text.startsWith('Screen Monitoring-এ ধরা স্ক্রিনের লেখা'));
  assert.ok(text.includes('[09:06:03]\n'));
  // Tail kept: last line present, first lines clipped away.
  assert.ok(text.includes('c9-l87-'));
  assert.ok(!text.includes('c9-l00-'));
  assert.ok(!text.includes('old-l00-'));

  const draft = buildScreenContextDraft(text);
  assert.ok(draft.length <= CHAT_DRAFT_MAX_LENGTH);
  assert.ok(draft.includes('c9-l87-'));

  // Same tail clipping under an explicit small budget.
  const small = buildMonitoringContextText(
    [{ capturedAtMs: t, text: distinctLineCapture('c9', 20) }],
    300,
  );
  assert.ok(small.length > 0 && small.length <= 300);
  assert.ok(small.includes('[09:05:03]\n'));
  assert.ok(small.includes('c9-l19-'));
  assert.ok(!small.includes('c9-l00-'));
});

test('detailed result reports kept/dropped/clipped counts for the UI indicator', () => {
  const t = new Date(2026, 11, 14, 9, 5, 3).getTime();
  const three = [0, 1, 2].map((index) => ({
    capturedAtMs: t + index * 60_000,
    text: distinctLineCapture(`c${index}`),
  }));
  const fitted = buildMonitoringContextTextDetailed(three);
  assert.equal(fitted.totalUsableCount, 3);
  assert.equal(fitted.keptCount, 2);
  assert.equal(fitted.droppedCount, 1);
  assert.equal(fitted.clipped, false);
  assert.ok(fitted.text.length > 0);

  const oversized = buildMonitoringContextTextDetailed([
    { capturedAtMs: t, text: distinctLineCapture('old', 37) },
    { capturedAtMs: t + 60_000, text: distinctLineCapture('c9', 88) },
  ]);
  assert.equal(oversized.totalUsableCount, 2);
  assert.equal(oversized.keptCount, 1);
  assert.equal(oversized.droppedCount, 1);
  assert.equal(oversized.clipped, true);
  assert.ok(oversized.text.includes('c9-l87-'));
});

test('reservedLength shrinks the monitoring budget so combined draft fits Chat', () => {
  const t = new Date(2026, 11, 14, 9, 5, 3).getTime();
  const captures = [0, 1, 2].map((index) => ({
    capturedAtMs: t + index * 60_000,
    text: distinctLineCapture(`c${index}`),
  }));
  const userText = 'u'.repeat(2_000);
  const text = buildMonitoringContextText(captures, undefined, { reservedLength: userText.length + 2 });
  assert.ok(text.length <= computeScreenContextBudget(userText.length + 2));
  assert.ok(text.includes('c2-l36-'));
  assert.ok(!text.includes('c1-l00-'));

  const draft = buildScreenContextDraft(text, CHAT_DRAFT_MAX_LENGTH, {
    keep: 'tail',
    reservedLength: userText.length + 2,
  });
  assert.ok(`${userText}\n\n${draft}`.length <= CHAT_DRAFT_MAX_LENGTH);
  assert.ok(draft.includes('c2-l36-'));
});

test('redaction expansion is measured before selection, so Chat keeps the newest tail', () => {
  const t = new Date(2026, 11, 14, 9, 5, 3).getTime();
  // Raw lines carry a 10-digit number that redaction expands to
  // "[phone/account number]" (+12 chars/line). Measured raw, two captures
  // would fit the budget and Chat would truncate the newest one's tail;
  // measured post-redaction, only the newest capture fits whole.
  const captures = [0, 1, 2].map((index) => ({
    capturedAtMs: t + index * 60_000,
    text: Array.from({ length: 37 }, (_, line) =>
      `c${index}-l${String(line).padStart(2, '0')} call 4155550132 ${'x'.repeat(20)}`).join('\n'),
  }));

  const monitoringText = buildMonitoringContextText(captures);
  assert.ok(monitoringText.length <= SCREEN_MONITORING_CONTEXT_MAX_LENGTH);
  assert.ok(monitoringText.includes('[phone/account number]'));
  assert.ok(!monitoringText.includes('4155550132'));

  const draft = buildScreenContextDraft(monitoringText);
  assert.ok(draft.length <= CHAT_DRAFT_MAX_LENGTH);
  assert.ok(draft.includes('c2-l36 call [phone/account number]'));
  assert.ok(!draft.includes('c0-l00'));
});

test('buildMonitoringContextText returns empty for no usable captures', () => {
  assert.equal(buildMonitoringContextText([]), '');
  assert.equal(buildMonitoringContextText([{ capturedAtMs: 1, text: '  ' }]), '');
  assert.ok(SCREEN_MONITORING_CONTEXT_MAX_LENGTH > 0);
});

test('formatCaptureTime and formatMonitoringRemaining are deterministic', () => {
  const t = new Date(2026, 0, 2, 3, 4, 5).getTime();
  assert.equal(formatCaptureTime(t), '03:04:05');
  assert.equal(formatCaptureTime(Number.NaN), '--:--:--');
  assert.equal(formatMonitoringRemaining(0), '0:00');
  assert.equal(formatMonitoringRemaining(61_000), '1:01');
  assert.equal(formatMonitoringRemaining(3_661_000), '1:01:01');
  assert.equal(formatMonitoringRemaining(-5_000), '0:00');
});
