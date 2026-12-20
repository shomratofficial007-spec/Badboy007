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

test('poll once stays idle without a local token and never claims or runs remotely', async () => {
  let ran = false;
  let fetched = false;
  const { deps, logs } = fakeDependencies({
    getLocalToken: () => null,
    fetchNextJob: async () => {
      fetched = true;
      return { id: 'job-1', command: 'echo hi', cwd: null, timeoutMs: 5000, status: 'running' };
    },
    runLocalCommand: async () => {
      ran = true;
      return { exitCode: 0, stdout: '', stderr: '', truncated: false };
    },
  });
  // Token is resolved before claiming, so nothing is marked running
  // server-side while the local server cannot be reached yet.
  assert.equal(await pollTerminalJobOnce(deps), 'idle');
  assert.equal(fetched, false);
  assert.equal(ran, false);
  assert.ok(logs.some((line) => line.includes('token')));
});

test('poll once stays idle before the local server is ready and never claims', async () => {
  let fetched = false;
  const { deps, posted } = fakeDependencies({
    isTerminalReady: async () => false,
    fetchNextJob: async () => {
      fetched = true;
      return { id: 'job-1', command: 'echo hi', cwd: null, timeoutMs: 5000, status: 'running' };
    },
  });
  // The native running flag flips before Node listens; claiming in that
  // window would fail the job forever on connection-refused.
  assert.equal(await pollTerminalJobOnce(deps), 'idle');
  assert.equal(fetched, false);
  assert.deepEqual(posted, []);
});

test('poll once claims only after the local server reports ready', async () => {
  const seenTokens: string[] = [];
  const { deps, posted } = fakeDependencies({
    isTerminalReady: async (token) => {
      seenTokens.push(token);
      return true;
    },
  });
  assert.equal(await pollTerminalJobOnce(deps), 'ran');
  assert.deepEqual(seenTokens, ['local-token']);
  assert.deepEqual(posted, [{ id: 'job-1', exitCode: 0 }]);
});

test('poll once reports errors instead of throwing', async () => {
  const { deps, logs } = fakeDependencies({
    fetchNextJob: async () => { throw new Error('offline'); },
  });
  assert.equal(await pollTerminalJobOnce(deps), 'error');
  assert.ok(logs.some((line) => line.includes('offline')));
});

test('poll once re-posts the same successful result when the first result POST fails', async () => {
  const attempts: Array<{ exitCode: number | null; stdout: string }> = [];
  let calls = 0;
  const { deps, logs } = fakeDependencies({
    retryDelayMs: 0,
    postJobResult: async (_id, result) => {
      calls += 1;
      attempts.push({ exitCode: result.exitCode, stdout: result.stdout });
      if (calls === 1) throw new Error('Worker returned 503');
    },
  });
  assert.equal(await pollTerminalJobOnce(deps), 'ran');
  assert.equal(calls, 2);
  // Both attempts carry the real command output; never a failure rewrite.
  assert.deepEqual(attempts, [
    { exitCode: 0, stdout: 'hi\n' },
    { exitCode: 0, stdout: 'hi\n' },
  ]);
  assert.ok(logs.some((line) => line.includes('retrying same result')));
});

test('poll once never rewrites a successful command as failed when every result POST fails', async () => {
  const attempts: Array<number | null> = [];
  const { deps } = fakeDependencies({
    retryDelayMs: 0,
    postJobResult: async (_id, result) => {
      attempts.push(result.exitCode);
      throw new Error('Worker unavailable');
    },
  });
  assert.equal(await pollTerminalJobOnce(deps), 'error');
  assert.equal(attempts.length, 3);
  assert.ok(attempts.every((exitCode) => exitCode === 0));
});

test('poll once treats an already-finished server reply as a stored final result', async () => {
  let calls = 0;
  const { deps, logs } = fakeDependencies({
    retryDelayMs: 0,
    postJobResult: async () => {
      calls += 1;
      throw new Error('Terminal job already finished.');
    },
  });
  assert.equal(await pollTerminalJobOnce(deps), 'ran');
  assert.equal(calls, 1);
  assert.ok(logs.some((line) => line.includes('already recorded')));
});

test('poll once bounds an oversized result before posting so the Worker body limit cannot strand the job', async () => {
  const postedResults: Array<{ exitCode: number | null; stdout: string; stderr: string; truncated: boolean }> = [];
  const { deps } = fakeDependencies({
    retryDelayMs: 0,
    // 40 KiB of NUL bytes: within the phone-side raw cap, but JSON \u0000
    // escaping expands it past the Worker 200,000-char body limit.
    runLocalCommand: async () => ({ exitCode: 0, stdout: '\0'.repeat(40 * 1024), stderr: '', truncated: false }),
    postJobResult: async (_id, result) => {
      postedResults.push({ exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr, truncated: result.truncated });
      const body = JSON.stringify({
        exitCode: result.exitCode,
        signal: result.signal ?? null,
        stdout: result.stdout,
        stderr: result.stderr,
        truncated: result.truncated,
      });
      assert.ok(body.length <= 200_000, `encoded result body too large: ${body.length}`);
    },
  });
  assert.equal(await pollTerminalJobOnce(deps), 'ran');
  assert.equal(postedResults.length, 1);
  assert.equal(postedResults[0].exitCode, 0);
  assert.equal(postedResults[0].truncated, true);
  assert.ok(postedResults[0].stdout.length < 40 * 1024);
});

test('poll once posts an in-limit oversized-looking result unchanged (192k JSON under the 200k Worker limit)', async () => {
  const postedResults: Array<{ stdout: string; truncated: boolean }> = [];
  const { deps } = fakeDependencies({
    retryDelayMs: 0,
    // 32,000 NUL bytes encode to ~192k JSON chars: under the Worker limit,
    // so the result must be delivered byte-for-byte, not halved.
    runLocalCommand: async () => ({ exitCode: 0, stdout: '\0'.repeat(32_000), stderr: '', truncated: false }),
    postJobResult: async (_id, result) => {
      postedResults.push({ stdout: result.stdout, truncated: result.truncated });
    },
  });
  assert.equal(await pollTerminalJobOnce(deps), 'ran');
  assert.equal(postedResults.length, 1);
  assert.equal(postedResults[0].stdout.length, 32_000);
  assert.equal(postedResults[0].truncated, false);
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
