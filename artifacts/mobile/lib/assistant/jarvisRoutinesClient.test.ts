import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

type Call = { path: string; method: string; body?: Record<string, unknown> };
const calls: Call[] = [];
let response: unknown = { routines: [] };

mock.module('./ownerJsonRequest', {
  namedExports: {
    requestOwnerJson: async (path: string, method: string, body?: Record<string, unknown>) => {
      calls.push({ path, method, ...(body ? { body } : {}) });
      return response;
    },
  },
});

const clientPromise = import('./jarvisRoutinesClient');

test('listJarvisRoutineConfigs parses config_json views and stays owner-scoped', async () => {
  const client = await clientPromise;
  calls.length = 0;
  response = {
    routines: [
      { id: 'r1', kind: 'morning_briefing', active: true, schedule: '08:00', config: { hour: 8, minute: 0, timezone: 'Asia/Kolkata' } },
      { id: 'r2', kind: 'deadline_threshold', active: true, config: { hours: 48 } },
      { id: 'broken' },
    ],
  };
  const rows = await client.listJarvisRoutineConfigs();
  assert.deepEqual(calls, [{ path: '/jarvis/routines', method: 'GET' }]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].config.timezone, 'Asia/Kolkata');
  assert.equal(rows[1].config.hours, 48);
});

test('routine save helpers POST the validated config payloads', async () => {
  const client = await clientPromise;
  calls.length = 0;
  response = { routine: { routineId: 'r1' } };
  assert.equal(
    await client.saveMorningBriefingRoutine({ enabled: true, hour: 9, minute: 30, timezone: 'UTC' }),
    true,
  );
  assert.equal(
    await client.saveDeadlineThresholdRoutine(72),
    true,
  );
  assert.equal(calls[0].path, '/jarvis/routines');
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, { kind: 'morning_briefing', config: { enabled: true, hour: 9, minute: 30, timezone: 'UTC' } });
  assert.deepEqual(calls[1], { path: '/jarvis/routines', method: 'GET' });
  assert.equal(calls[2].method, 'POST');
  assert.deepEqual(calls[2].body, { kind: 'deadline_threshold', config: { hours: 72 } });
  assert.deepEqual(calls[3], { path: '/jarvis/routines', method: 'GET' });
});
