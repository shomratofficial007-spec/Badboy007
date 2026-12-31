import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEVICE_INTERNAL_TOOLS,
  InternalSkillJobCancelledError,
  extractMiniAppPreview,
  extractQueuedInternalSkillJob,
  formatInternalSkillJobResult,
  isDeviceInternalTool,
  pollInternalSkillJob,
  type InternalSkillJob,
} from './internalSkillJobs';

const queuedJob = {
  id: 'job_123',
  skillId: 'browser_control',
  tool: 'browser_read',
  args: {},
  status: 'completed',
  result: JSON.stringify({ url: 'https://example.com', text: 'Page text' }),
  error: null,
  createdAt: '2026-12-29T00:00:00.000Z',
  updatedAt: '2026-12-29T00:00:01.000Z',
} as const;

test('queued device job acknowledgement is extracted only from matching internal outputs', () => {
  const framed = [
    '<<<UNTRUSTED_DATA source="internal:browser_control/browser_read">>>',
    '{"queued":true,"jobId":"job_abc","status":"queued","skillId":"browser_control","tool":"browser_read","note":"Device job queued."}',
    '<<<END_UNTRUSTED_DATA>>>',
  ].join('\n');
  const result = {
    sourceType: 'internal',
    outputs: [{ tool: 'browser_read', output: framed }],
  };
  assert.deepEqual(extractQueuedInternalSkillJob(result), {
    jobId: 'job_abc', skillId: 'browser_control', tool: 'browser_read',
  });

  // External or synthesized outputs cannot spoof a queued device job.
  assert.equal(extractQueuedInternalSkillJob({ ...result, sourceType: 'adapter' }), null);
  assert.equal(extractQueuedInternalSkillJob({ ...result, sourceType: 'synthesized' }), null);
  assert.equal(extractQueuedInternalSkillJob({
    sourceType: 'internal',
    outputs: [{ tool: 'browser_read', output: framed.replace('"tool":"browser_read"', '"tool":"browser_click"') }],
  }), null);
  // Non-device tools and malformed ids are rejected.
  assert.equal(extractQueuedInternalSkillJob({
    sourceType: 'internal',
    outputs: [{ tool: 'classify', output: '{"queued":true,"jobId":"j1","status":"queued","skillId":"content_classification","tool":"classify"}' }],
  }), null);
  assert.equal(extractQueuedInternalSkillJob({
    sourceType: 'internal',
    outputs: [{ tool: 'browser_read', output: '{"queued":true,"jobId":"../bad","status":"queued","skillId":"browser_control","tool":"browser_read"}' }],
  }), null);
  assert.equal(isDeviceInternalTool('browser_control', 'browser_read'), true);
  assert.equal(isDeviceInternalTool('content_classification', 'classify'), false);
  assert.equal(DEVICE_INTERNAL_TOOLS.mini_app_development.includes('mini_app_run'), true);
});

test('pollInternalSkillJob polls queued/running jobs until completion and handles failures', async () => {
  const statuses: InternalSkillJob['status'][] = ['queued', 'running', 'completed'];
  const sleeps: number[] = [];
  let calls = 0;
  let now = 0;
  const job = await pollInternalSkillJob('job_123', {
    intervalMs: 20,
    timeoutMs: 100,
    now: () => now,
    sleep: async (ms) => { sleeps.push(ms); now += ms; },
    getJob: async (id) => {
      assert.equal(id, 'job_123');
      const status = statuses[calls++];
      return { ...queuedJob, status };
    },
  });
  assert.equal(job.status, 'completed');
  assert.deepEqual(sleeps, [20, 20]);

  const failed = await pollInternalSkillJob('job_123', {
    intervalMs: 5,
    timeoutMs: 100,
    sleep: async () => {},
    getJob: async () => ({ ...queuedJob, status: 'failed', result: null, error: 'device failed' }),
  });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'device failed');

  await assert.rejects(pollInternalSkillJob('bad id', {
    getJob: async () => ({ ...queuedJob }),
  }), /job id is invalid/);

  await assert.rejects(pollInternalSkillJob('job_123', {
    getJob: async () => ({ ...queuedJob, status: 'unknown' as InternalSkillJob['status'] }),
  }), /status response is invalid/);

  await assert.rejects(pollInternalSkillJob('job_123', {
    getJob: async () => null as unknown as InternalSkillJob,
  }), /status response is invalid/);
});

test('pollInternalSkillJob times out for stuck jobs and stops when cancelled', async () => {
  let clock = 0;
  await assert.rejects(pollInternalSkillJob('job_123', {
    intervalMs: 10,
    timeoutMs: 30,
    now: () => clock,
    sleep: async () => { clock += 10; },
    getJob: async () => ({ ...queuedJob, status: 'queued' }),
  }), /ফল সময়মতো আসেনি/);

  let polls = 0;
  await assert.rejects(pollInternalSkillJob('job_123', {
    timeoutMs: 1000,
    sleep: async () => {},
    shouldStop: () => polls >= 1,
    getJob: async () => {
      polls += 1;
      return { ...queuedJob, status: 'queued' };
    },
  }), (error: unknown) => error instanceof InternalSkillJobCancelledError);
  assert.equal(polls, 1);
});

test('mini-app preview extraction and job result formatting stay bounded', () => {
  const previewHtml = '<html><body><h1>Notes</h1></body></html>';
  const runResult = JSON.stringify({
    name: 'Notes',
    status: 'preview-ready',
    previewPath: 'miniapps/notes/index.html',
    previewHtml,
    previewTruncated: false,
  });
  const preview = extractMiniAppPreview({ tool: 'mini_app_run', result: runResult });
  assert.ok(preview);
  assert.equal(preview.previewHtml, previewHtml);
  assert.equal(preview.previewTruncated, false);
  assert.equal(preview.summary.includes('previewHtml'), false);
  assert.match(preview.summary, /"status": "preview-ready"/);

  assert.equal(extractMiniAppPreview({ tool: 'browser_read', result: runResult }), null);
  assert.equal(extractMiniAppPreview({ tool: 'mini_app_run', result: 'not json' }), null);
  assert.equal(extractMiniAppPreview({ tool: 'mini_app_run', result: JSON.stringify({ previewHtml: 'x'.repeat(60_001) }) }), null);

  const textJob = { status: 'completed' as const, tool: 'browser_read', result: runResult };
  const formatted = formatInternalSkillJobResult({ ...textJob, result: JSON.stringify({ url: 'https://example.com', text: 'Hello', truncated: false }) });
  assert.equal(formatted, 'Hello');

  const miniFormatted = formatInternalSkillJobResult({ status: 'completed', tool: 'mini_app_run', result: runResult });
  assert.equal(miniFormatted.includes('previewHtml'), false);
  assert.match(miniFormatted, /Notes/);

  const plainFormatted = formatInternalSkillJobResult({ status: 'completed', tool: 'pet_generate', result: '{"generated":true}' });
  assert.equal(plainFormatted, JSON.stringify({ generated: true }, null, 2));

  assert.equal(formatInternalSkillJobResult({ status: 'failed', tool: 'browser_read', result: null, error: 'Device offline' }), 'Device offline');
  assert.equal(formatInternalSkillJobResult({ status: 'failed', tool: 'browser_read', result: null, error: null }), 'ডিভাইসে কাজটি ব্যর্থ হয়েছে।');
  assert.equal(formatInternalSkillJobResult({ status: 'completed', tool: 'browser_read', result: null }), '');
  assert.equal(formatInternalSkillJobResult({ status: 'completed', tool: 'browser_read', result: 'plain text' }), 'plain text');
});
