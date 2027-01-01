import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createJarvisClient,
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
  const request = async <T>(path: string, method: 'GET' | 'POST' | 'DELETE', body?: Record<string, unknown>): Promise<T> => {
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

  const empty = parseJarvisBriefing(undefined);
  assert.equal(empty.mode, 'off');
  assert.equal(empty.enabled, false);
  assert.equal(empty.memoryCount, null, 'an unknown count must stay unknown, never 0');
  assert.deepEqual(empty.unreadDeliveries, []);
  assert.deepEqual(empty.commitments, []);
  assert.deepEqual(empty.nextActions, []);

  const damaged = parseJarvisBriefing({
    mode: 'quiet',
    unreadDeliveries: [{ id: 7 }, 'nope', { id: 'd9', kind: 'alert', title: 't', body: 'b', mode: 'quiet', createdAt: '' }],
    commitments: [1, 'real'],
  });
  assert.equal(damaged.mode, 'quiet');
  assert.equal(damaged.unreadDeliveries.length, 1, 'damaged deliveries are dropped, not rendered');
  assert.deepEqual(damaged.commitments, ['real']);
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

test('briefing items keep deliveries, commitments and next actions in order', () => {
  const items = jarvisBriefingItems(parseJarvisBriefing(BRIEFING));
  assert.deepEqual(items.map((item) => item.kind), ['delivery', 'delivery', 'commitment', 'action']);
  assert.match(items[0].text, /^Briefing · Jarvis briefing/);
  assert.match(items[1].text, /^Alert · Terminal command failed/);
  assert.match(items[2].text, /^Commitment · Ship on Friday/);
  assert.match(items[3].text, /^Next · Ask Jarvis/);
  assert.equal(new Set(items.map((item) => item.id)).size, items.length, 'every row needs a stable key');
  assert.deepEqual(jarvisBriefingItems(parseJarvisBriefing(null)), []);
});

test('the send guard mirrors the Worker message limits', () => {
  assert.equal(jarvisSendGuard('   '), 'Ask Jarvis something first.');
  assert.equal(jarvisSendGuard('x'.repeat(2_001)).includes('too long'), true);
  assert.equal(jarvisSendGuard('  hello   jarvis  '), null);
  assert.equal(jarvisSendGuard('hello jarvis'), null);
});
