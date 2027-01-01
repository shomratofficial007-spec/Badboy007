import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createJarvisClient,
  jarvisAlertIsScheduled,
  jarvisAlertKindLabel,
  jarvisAlertText,
  jarvisAnswerChip,
  jarvisBriefingItems,
  jarvisFallsBackToChat,
  jarvisIsOn,
  jarvisIsQuiet,
  jarvisModeHint,
  jarvisModeLabel,
  jarvisPhaseForAnswer,
  jarvisPhaseLabel,
  jarvisPowerTarget,
  jarvisQuietTarget,
  jarvisRoutineKindLabel,
  jarvisSendGuard,
  parseJarvisAnswer,
  parseJarvisBriefing,
  parseJarvisState,
} from './jarvisMode';

const STATE = { mode: 'ambient', updatedAt: '2026-12-31T10:00:00.000Z' };

const BRIEFING = {
  generatedAt: '2026-12-31T10:00:00.000Z',
  mode: 'ambient',
  enabled: true,
  summary: 'Jarvis is in ambient mode. 4 project memories saved.',
  memoryCount: 4,
  activeRoutines: 0,
  enabledInternalSkills: 3,
  githubConnected: true,
  pendingAlerts: 2,
  upcomingDeadlines: [
    { alertId: 'a9', title: 'Sponsor reply due', at: '2027-01-02T18:00:00.000Z' },
    { alertId: 'a-broken', title: 'Not a date', at: 'someday' },
  ],
  deadlineSource: "jarvis_pending_alerts.kind='deadline_soon' payload.at (structured ISO timestamp only)",
  unreadDeliveries: [
    { id: 'd1', kind: 'briefing', title: 'Jarvis briefing — ambient', body: 'All quiet.', mode: 'ambient', createdAt: '2026-12-31T06:17:00.000Z' },
    { id: 'd2', kind: 'alert', title: 'Terminal command failed', body: '“pnpm build” exited with code 2.', mode: 'ambient', createdAt: '2026-12-31T07:00:00.000Z' },
  ],
  commitments: ['Ship on Friday'],
  nextActions: ['Ask Jarvis to search the web.'],
};

type Call = { path: string; method: string; body?: Record<string, unknown> };

function fakeRequester(payloads: Record<string, unknown>) {
  const calls: Call[] = [];
  const request = async <T>(path: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', body?: Record<string, unknown>): Promise<T> => {
    calls.push({ path, method, ...(body ? { body } : {}) });
    return payloads[`${method} ${path}`] as T;
  };
  return { calls, request };
}

/* -------------------------------------------------------------- parsing */

test('parseJarvisState falls back to off for anything that is not a known mode', () => {
  assert.deepEqual(parseJarvisState(STATE), STATE);
  assert.deepEqual(parseJarvisState({ mode: 'banana' }), { mode: 'off', updatedAt: null });
  assert.deepEqual(parseJarvisState(null), { mode: 'off', updatedAt: null });
  assert.deepEqual(parseJarvisState('ambient'), { mode: 'off', updatedAt: null });
});

test('parseJarvisBriefing keeps real data and safe defaults for damaged payloads', () => {
  const parsed = parseJarvisBriefing(BRIEFING);
  assert.equal(parsed.mode, 'ambient');
  assert.equal(parsed.enabled, true);
  assert.equal(parsed.memoryCount, 4);
  assert.equal(parsed.unreadDeliveries.length, 2);
  assert.equal(parsed.unreadDeliveries[1].kind, 'alert');
  assert.deepEqual(parsed.commitments, ['Ship on Friday']);
  assert.equal(parsed.pendingAlerts, 2);
  assert.equal(parsed.upcomingDeadlines.length, 1, 'a deadline without a parseable date is dropped, never guessed');
  assert.equal(parsed.upcomingDeadlines[0].title, 'Sponsor reply due');
  assert.match(parsed.deadlineSource, /jarvis_pending_alerts/);

  const empty = parseJarvisBriefing(undefined);
  assert.equal(empty.mode, 'off');
  assert.equal(empty.enabled, false);
  assert.equal(empty.memoryCount, null, 'an unknown count must stay unknown, never 0');
  assert.equal(empty.pendingAlerts, null, 'an unknown alert count must stay unknown, never 0');
  assert.deepEqual(empty.unreadDeliveries, []);
  assert.deepEqual(empty.upcomingDeadlines, []);
  assert.equal(empty.deadlineSource, '');
  assert.deepEqual(empty.commitments, []);
  assert.deepEqual(empty.nextActions, []);

  const damaged = parseJarvisBriefing({
    mode: 'quiet',
    unreadDeliveries: [{ id: 7 }, 'nope', { id: 'd9', kind: 'alert', title: 't', body: 'b', mode: 'quiet', createdAt: '' }],
    commitments: [1, 'real'],
    upcomingDeadlines: [{ alertId: 'a1', title: 'ok', at: '2027-01-05T09:00:00.000Z' }, { at: 42 }, null],
    pendingAlerts: 'three',
  });
  assert.equal(damaged.mode, 'quiet');
  assert.equal(damaged.unreadDeliveries.length, 1, 'damaged deliveries are dropped, not rendered');
  assert.deepEqual(damaged.commitments, ['real']);
  assert.equal(damaged.upcomingDeadlines.length, 1);
  assert.equal(damaged.pendingAlerts, null, 'a non-numeric count must stay unknown');
});

test('parseJarvisAnswer keeps only known statuses and never invents a reply', () => {
  assert.deepEqual(parseJarvisAnswer({ status: 'completed', reply: 'done', skillName: 'Web' }), {
    status: 'completed', reply: 'done', skillName: 'Web',
  });
  assert.equal(parseJarvisAnswer({ status: 'made_up', reply: 'x' }).status, 'error');
  assert.deepEqual(parseJarvisAnswer(null), { status: 'error', reply: '' });
  assert.equal(parseJarvisAnswer({ status: 'no_route' }).reply, '');
});

/* --------------------------------------------------------------- client */

test('createJarvisClient hits the three Jarvis endpoints with the verified owner token flow', async () => {
  const { calls, request } = fakeRequester({
    'GET /jarvis/state': STATE,
    'POST /jarvis/state': { mode: 'quiet', updatedAt: '2026-12-31T11:00:00.000Z' },
    'GET /jarvis/briefing': BRIEFING,
    'POST /jarvis/briefing': { markedRead: 2 },
    'POST /jarvis/answer': { status: 'completed', reply: 'ok', skillName: 'Web & Information Gathering' },
  });
  const client = createJarvisClient(request);

  assert.deepEqual(await client.getState(), STATE);
  assert.deepEqual(await client.setMode('quiet'), { mode: 'quiet', updatedAt: '2026-12-31T11:00:00.000Z' });
  assert.equal((await client.getBriefing()).unreadDeliveries.length, 2);
  assert.equal(await client.markBriefingsRead(), 2);
  const answer = await client.ask('search the web for news');
  assert.equal(answer.status, 'completed');
  assert.equal(answer.skillName, 'Web & Information Gathering');

  assert.deepEqual(calls, [
    { path: '/jarvis/state', method: 'GET' },
    { path: '/jarvis/state', method: 'POST', body: { mode: 'quiet' } },
    { path: '/jarvis/briefing', method: 'GET' },
    { path: '/jarvis/briefing', method: 'POST', body: { action: 'markRead' } },
    { path: '/jarvis/answer', method: 'POST', body: { message: 'search the web for news' } },
  ]);
});

test('createJarvisClient survives a damaged markRead response', async () => {
  const { request } = fakeRequester({ 'POST /jarvis/briefing': { markedRead: 'two' } });
  assert.equal(await createJarvisClient(request).markBriefingsRead(), 0);
});

test('createJarvisClient covers the alert, commitment and reminder endpoints', async () => {
  const alert = {
    id: 'terminal_job-job-1',
    kind: 'skill_job_failed',
    payload: { title: 'Terminal command failed', body: '"pnpm build" exited with code 2.' },
    createdAt: '2026-12-31T06:17:00.000Z',
  };
  const commitment = {
    id: 'm1',
    content: 'Ship on Friday',
    source: 'jarvis',
    createdAt: '2026-12-31T06:00:00.000Z',
    updatedAt: '2026-12-31T06:00:00.000Z',
  };
  const { calls, request } = fakeRequester({
    'GET /jarvis/alerts/pending': { alerts: [alert, { id: 'x', kind: 'not_a_kind', payload: {} }], deliveredNow: 1 },
    'POST /jarvis/alerts/terminal_job-job-1/dismiss': { id: 'terminal_job-job-1', dismissed: true },
    'GET /jarvis/commitments': { commitments: [commitment, { id: 'broken' }] },
    'POST /jarvis/commitments': { commitment },
    'PATCH /jarvis/commitments/m1': { commitment: { ...commitment, content: 'Ship on Thursday' } },
    'DELETE /jarvis/commitments/m1': { id: 'm1', deleted: true },
    'POST /jarvis/reminders': {
      alert: { id: 'r1', kind: 'reminder', payload: { title: 'Reminder', message: 'Call the sponsor' }, createdAt: '2026-12-31T06:30:00.000Z' },
    },
  });
  const client = createJarvisClient(request);

  const pending = await client.listPendingAlerts();
  assert.equal(pending.length, 1, 'an unknown alert kind is dropped, never rendered');
  assert.equal(pending[0].kind, 'skill_job_failed');
  assert.equal(await client.dismissAlert('terminal_job-job-1'), true);
  assert.equal((await client.listCommitments()).length, 1, 'a commitment without content is dropped');
  assert.equal((await client.createCommitment('Ship on Friday'))?.id, 'm1');
  assert.equal((await client.updateCommitment('m1', 'Ship on Thursday'))?.content, 'Ship on Thursday');
  assert.equal(await client.removeCommitment('m1'), true);
  assert.equal((await client.createReminder('Call the sponsor', 'Reminder'))?.kind, 'reminder');

  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.path}`),
    [
      'GET /jarvis/alerts/pending',
      'POST /jarvis/alerts/terminal_job-job-1/dismiss',
      'GET /jarvis/commitments',
      'POST /jarvis/commitments',
      'PATCH /jarvis/commitments/m1',
      'DELETE /jarvis/commitments/m1',
      'POST /jarvis/reminders',
    ],
  );
  assert.deepEqual(calls[3]?.body, { content: 'Ship on Friday' });
  assert.deepEqual(calls[6]?.body, { message: 'Call the sponsor', title: 'Reminder' });
});

test('createJarvisClient covers scheduled reminders, manual alerts, routines and commitment search', async () => {
  const scheduledAlert = {
    id: 'r2',
    kind: 'reminder',
    payload: { title: 'Reminder', message: 'Later', at: '2027-01-02T09:00:00.000Z' },
    createdAt: '2027-01-01T10:00:00.000Z',
    notBefore: '2027-01-02T09:00:00.000Z',
  };
  const routine = {
    id: 'rt1',
    name: 'Morning briefing',
    kind: 'briefing',
    schedule: 'daily 09:00',
    active: true,
    createdAt: '2027-01-01T06:00:00.000Z',
    updatedAt: '2027-01-01T06:00:00.000Z',
  };
  const { calls, request } = fakeRequester({
    'POST /jarvis/reminders': { alert: scheduledAlert },
    'POST /jarvis/alerts': { alert: { ...scheduledAlert, id: 'a1', kind: 'deadline_soon' } },
    'GET /jarvis/routines': { routines: [routine, { id: 'broken' }] },
    'POST /jarvis/routines': { routine },
    'PATCH /jarvis/routines/rt1': { routine: { ...routine, active: false } },
    'DELETE /jarvis/routines/rt1': { id: 'rt1', deleted: true },
    'GET /jarvis/commitments?q=ship&limit=10&offset=5': { commitments: [] },
  });
  const client = createJarvisClient(request);

  const reminder = await client.createReminder('Later', undefined, '2027-01-02T09:00:00.000Z');
  assert.equal(reminder?.notBefore, '2027-01-02T09:00:00.000Z');
  assert.equal(jarvisAlertIsScheduled(reminder!, Date.parse('2027-01-01T00:00:00.000Z')), true);
  assert.equal(jarvisAlertIsScheduled(reminder!, Date.parse('2027-01-03T00:00:00.000Z')), false);

  assert.equal((await client.createAlert({ kind: 'deadline_soon', title: 'Due', at: '2027-01-05T09:00:00.000Z' }))?.kind, 'deadline_soon');
  assert.equal((await client.listRoutines()).length, 1, 'a routine without a name is dropped, never rendered');
  assert.equal((await client.createRoutine({ name: 'Morning briefing', kind: 'briefing', schedule: 'daily 09:00' }))?.id, 'rt1');
  assert.equal((await client.updateRoutine('rt1', { active: false }))?.active, false);
  assert.equal(await client.removeRoutine('rt1'), true);
  assert.deepEqual(await client.listCommitments({ query: 'ship', limit: 10, offset: 5 }), []);

  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.path}`),
    [
      'POST /jarvis/reminders',
      'POST /jarvis/alerts',
      'GET /jarvis/routines',
      'POST /jarvis/routines',
      'PATCH /jarvis/routines/rt1',
      'DELETE /jarvis/routines/rt1',
      'GET /jarvis/commitments?q=ship&limit=10&offset=5',
    ],
  );
  assert.deepEqual(calls[0]?.body, { message: 'Later', at: '2027-01-02T09:00:00.000Z' });
  assert.deepEqual(calls[1]?.body, { kind: 'deadline_soon', title: 'Due', at: '2027-01-05T09:00:00.000Z' });
  assert.deepEqual(calls[3]?.body, { name: 'Morning briefing', kind: 'briefing', schedule: 'daily 09:00' });
  assert.deepEqual(calls[4]?.body, { active: false });
});

test('routine kind labels are stable', () => {
  assert.equal(jarvisRoutineKindLabel('briefing'), 'Briefing');
  assert.equal(jarvisRoutineKindLabel('alert'), 'Alert');
});

/* ----------------------------------------------------------- view model */

test('mode labels, hints and switches describe every documented mode', () => {
  for (const mode of ['off', 'ambient', 'listening', 'working', 'alert', 'quiet'] as const) {
    assert.ok(jarvisModeLabel(mode).length > 0, mode);
    assert.ok(jarvisModeHint(mode).length > 0, mode);
  }
  assert.equal(jarvisIsOn('off'), false);
  assert.equal(jarvisIsOn('quiet'), true);
  assert.equal(jarvisIsQuiet('quiet'), true);
  assert.equal(jarvisIsQuiet('ambient'), false);
  assert.equal(jarvisPhaseLabel('working'), 'Working');
});

test('power and quiet switches map onto real server modes', () => {
  assert.equal(jarvisPowerTarget(true), 'ambient');
  assert.equal(jarvisPowerTarget(false), 'off');
  assert.equal(jarvisQuietTarget(true), 'quiet');
  assert.equal(jarvisQuietTarget(false), 'ambient');
});

test('answer phases and chat fallback follow the router status', () => {
  assert.equal(jarvisPhaseForAnswer('completed'), 'result');
  assert.equal(jarvisPhaseForAnswer('remembered'), 'result');
  assert.equal(jarvisPhaseForAnswer('needs_approval'), 'result');
  assert.equal(jarvisPhaseForAnswer('unconfigured'), 'result');
  assert.equal(jarvisPhaseForAnswer('error'), 'error');
  assert.equal(jarvisPhaseForAnswer('input_required'), 'error');
  assert.equal(jarvisPhaseForAnswer('no_route'), null);
  assert.equal(jarvisFallsBackToChat('no_route'), true);
  assert.equal(jarvisFallsBackToChat('completed'), false);
});

test('the skill-used chip is dismissible and always honest about approval', () => {
  assert.deepEqual(
    jarvisAnswerChip({ status: 'completed', reply: 'x', skillName: 'Web & Information Gathering', toolName: 'websearch' }),
    { id: 'jarvis-skill-Web & Information Gathering', label: 'Skill used · Web & Information Gathering' },
  );
  assert.deepEqual(
    jarvisAnswerChip({ status: 'remembered', reply: 'x' }),
    { id: 'jarvis-commitment', label: 'Memory · commitment saved' },
  );

  const approval = jarvisAnswerChip({ status: 'needs_approval', reply: 'x', skillName: 'Pet Pack' });
  assert.ok(approval);
  assert.match(approval.label, /Owner & user/);

  const unconfigured = jarvisAnswerChip({ status: 'unconfigured', reply: 'x', skillName: 'Image & Video Generation' });
  assert.ok(unconfigured);
  assert.match(unconfigured.label, /Not configured/);

  assert.equal(jarvisAnswerChip({ status: 'error', reply: 'boom' }), null, 'a plain error needs no chip');
  assert.equal(jarvisAnswerChip({ status: 'no_route', reply: '' }), null);
  assert.equal(jarvisAnswerChip({ status: 'input_required', reply: 'send text' }), null);
});

test('briefing items keep deliveries and next actions in order without duplicating commitments', () => {
  const items = jarvisBriefingItems(parseJarvisBriefing(BRIEFING));
  assert.deepEqual(items.map((item) => item.kind), ['delivery', 'delivery', 'action']);
  assert.match(items[0].text, /^Briefing · Jarvis briefing/);
  assert.match(items[1].text, /^Alert · Terminal command failed/);
  assert.match(items[2].text, /^Next · Ask Jarvis/);
  assert.equal(
    items.some((item) => item.text.startsWith('Commitment ·')),
    false,
    'commitments render once, in the interactive Commitments card',
  );
  assert.equal(new Set(items.map((item) => item.id)).size, items.length, 'every row needs a stable key');
  assert.deepEqual(jarvisBriefingItems(parseJarvisBriefing(null)), []);
});

test('the send guard mirrors the Worker message limits', () => {
  assert.equal(jarvisSendGuard('   '), 'Ask Jarvis something first.');
  assert.equal(jarvisSendGuard('x'.repeat(2_001)).includes('too long'), true);
  assert.equal(jarvisSendGuard('  hello   jarvis  '), null);
  assert.equal(jarvisSendGuard('hello jarvis'), null);
});

test('alert labels and text describe the queued payload without inventing anything', () => {
  assert.equal(jarvisAlertKindLabel('skill_job_failed'), 'Job failed');
  assert.equal(jarvisAlertKindLabel('deadline_soon'), 'Deadline soon');
  assert.equal(jarvisAlertKindLabel('sponsor_reply_pending'), 'Sponsor reply');
  assert.equal(jarvisAlertKindLabel('briefing'), 'Briefing');
  assert.equal(jarvisAlertKindLabel('reminder'), 'Reminder');

  assert.equal(
    jarvisAlertText({
      id: 'terminal_job-job-1',
      kind: 'skill_job_failed',
      payload: { title: 'Terminal command failed', body: '"pnpm build" exited with code 2.' },
      createdAt: '2026-12-31T06:17:00.000Z',
    }),
    'Terminal command failed — "pnpm build" exited with code 2.',
  );
  assert.equal(
    jarvisAlertText({ id: 'r1', kind: 'reminder', payload: { message: 'Call the sponsor' }, createdAt: '' }),
    'Reminder — Call the sponsor',
  );
  assert.equal(
    jarvisAlertText({ id: 'a1', kind: 'deadline_soon', payload: {}, createdAt: '' }),
    'Deadline soon',
    'an empty payload falls back to the kind label, never a made-up sentence',
  );
});
