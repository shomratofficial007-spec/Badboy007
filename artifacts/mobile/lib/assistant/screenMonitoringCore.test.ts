import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildMonitoringContextText,
  clampMonitoringDurationMin,
  clampMonitoringIntervalSec,
  formatCaptureTime,
  formatMonitoringRemaining,
  SCREEN_MONITORING_CONTEXT_MAX_LENGTH,
} from './screenMonitoringCore';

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
