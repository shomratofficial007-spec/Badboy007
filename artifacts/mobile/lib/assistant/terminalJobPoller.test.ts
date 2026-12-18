import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pollTerminalJobOnce, type TerminalJobPollerDependencies } from './terminalJobPoller';

function fakeDependencies(overrides: Partial<TerminalJobPollerDependencies> = {}) {
  const posted: Array<{ id: string; exitCode: number | null }> = [];
  const logs: string[] = [];
  const deps: TerminalJobPollerDependencies = {
    fetchNextJob: async () => ({ id: 'job-1', command: 'echo hi', cwd: null, timeoutMs: 5000, status: 'running' }),
    postJobResult: async (id, result) => { posted.push({ id, exitCode: result.exitCode }); },
    runLocalCommand: async () => ({ exitCode: 0, stdout: 'hi\n', stderr: '', truncated: false }),
    getLocalToken: () => 'local-token',
    onLog: (message) => logs.push(message),
    ...overrides,
  };
  return { deps, posted, logs };
}

test('poll once runs the claimed job locally and posts its bounded result', async () => {
  const { deps, posted, logs } = fakeDependencies();
  assert.equal(await pollTerminalJobOnce(deps), 'ran');
  assert.deepEqual(posted, [{ id: 'job-1', exitCode: 0 }]);
  assert.ok(logs.some((line) => line.includes('job-1')));
  assert.ok(logs.some((line) => line.includes('[REDACTED]')));
  assert.ok(logs.some((line) => line.includes('finished (exit 0)')));
  assert.ok(logs.every((line) => !line.includes('echo hi')));
});

test('poll once never logs raw AI command text or secrets', async () => {
  const secretCommand = 'echo ghp_supersecrettoken1234567890';
  const { deps, logs } = fakeDependencies({
    fetchNextJob: async () => ({
      id: 'job-secret',
      command: secretCommand,
      cwd: null,
      timeoutMs: 5000,
      status: 'running',
    }),
  });
  assert.equal(await pollTerminalJobOnce(deps), 'ran');
  assert.ok(logs.some((line) => line.includes('job-secret')));
  assert.ok(logs.some((line) => line.includes('[REDACTED]')));
  assert.ok(logs.every((line) => !line.includes('ghp_supersecrettoken')));
  assert.ok(logs.every((line) => !line.includes(secretCommand)));
});

test('poll once stays idle when the native terminal engine is not running', async () => {
  let fetched = false;
  let claimed = false;
  const { deps, logs } = fakeDependencies({
    isTerminalRunning: () => false,
    fetchNextJob: async () => {
      fetched = true;
      return { id: 'job-1', command: 'echo hi', cwd: null, timeoutMs: 5000, status: 'running' };
    },
    postJobResult: async () => { claimed = true; },
  });
  assert.equal(await pollTerminalJobOnce(deps), 'idle');
  assert.equal(fetched, false);
  assert.equal(claimed, false);
  assert.ok(logs.every((line) => !line.includes('job-1')));
});

test('poll once is idle when no job is queued', async () => {
  const { deps, posted } = fakeDependencies({ fetchNextJob: async () => null });
  assert.equal(await pollTerminalJobOnce(deps), 'idle');
  assert.deepEqual(posted, []);
});

test('poll once fails closed without a local token and never runs remotely', async () => {
  let ran = false;
  const { deps, logs } = fakeDependencies({
    getLocalToken: () => null,
    runLocalCommand: async () => {
      ran = true;
      return { exitCode: 0, stdout: '', stderr: '', truncated: false };
    },
  });
  assert.equal(await pollTerminalJobOnce(deps), 'error');
  assert.equal(ran, false);
  assert.ok(logs.some((line) => line.includes('token')));
});

test('poll once reports errors instead of throwing', async () => {
  const { deps, logs } = fakeDependencies({
    fetchNextJob: async () => { throw new Error('offline'); },
  });
  assert.equal(await pollTerminalJobOnce(deps), 'error');
  assert.ok(logs.some((line) => line.includes('offline')));
});

test('poll once finalizes a claimed job as failed when the local terminal request fails', async () => {
  const { deps, posted, logs } = fakeDependencies({
    runLocalCommand: async () => { throw new Error('socket closed'); },
  });
  assert.equal(await pollTerminalJobOnce(deps), 'error');
  assert.deepEqual(posted, [{ id: 'job-1', exitCode: null }]);
  assert.ok(logs.some((line) => line.includes('local terminal request failed')));
  assert.ok(logs.every((line) => !line.includes('echo hi')));
});
