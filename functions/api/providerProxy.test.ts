import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleProviderChatProxy, handleProviderModelsProxy } from './providerProxy.ts';

const originalFetch = globalThis.fetch;

async function responseCode(response: Response): Promise<unknown> {
  const body = await response.json() as { code?: unknown };
  return body.code;
}

test('provider chat proxy truncates oversize chat message arrays instead of 400', async () => {
  let received: unknown = null;
  globalThis.fetch = async (_url, init) => {
    received = JSON.parse(String(init?.body ?? '{}'));
    return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  };
  try {
    const many = Array.from({ length: 15 }, (_, index) => ({
      role: index === 0 ? 'system' : index % 2 === 0 ? 'assistant' : 'user',
      content: 'msg-' + index,
    }));
    const response = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'test-provider-key' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'qwen/qwen3.8-27b',
        messages: many,
      },
    );
    assert.equal(response.status, 200);
    const body = received as { messages?: unknown[] };
    assert.equal(body.messages?.length, 12);
    assert.equal((body.messages?.[0] as { content?: string })?.content, 'msg-3');
    assert.equal((body.messages?.[11] as { content?: string })?.content, 'msg-14');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider chat proxy surfaces upstream 400 detail without retired vendor labels', async () => {
  globalThis.fetch = async () =>
    Response.json(
      { error: { message: 'model does not exist', type: 'invalid_request_error' } },
      { status: 400 },
    );
  try {
    const response = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'test-provider-key' },
      }),
      {
        providerId: 'custom',
        baseUrl: 'https://proxy.example.com/v1',
        model: 'my-custom-model',
        messages: [{ role: 'user', content: 'hello' }],
      },
    );
    assert.equal(response.status, 400);
    const body = await response.json() as {
      code?: string;
      error?: string;
      upstreamStatus?: number;
    };
    assert.equal(body.code, 'PROVIDER_REQUEST_FAILED');
    assert.equal(body.upstreamStatus, 400);
    assert.match(String(body.error), /model does not exist/i);
    assert.doesNotMatch(String(body.error), /openrouter|omnirouter/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider chat proxy reports field-specific invalid model errors', async () => {
  const bannedFragment = ['g', 'pt'].join('');
  const response = await handleProviderChatProxy(
    new Request('https://worker.example/api/assistant/provider-chat', {
      method: 'POST',
      headers: { 'X-Provider-Key': 'test-provider-key' },
    }),
    {
      providerId: 'custom',
      baseUrl: 'https://proxy.example.com/v1',
      model: 'something-' + bannedFragment + '-mini',
      messages: [{ role: 'user', content: 'hello' }],
    },
  );
  assert.equal(response.status, 400);
  const body = await response.json() as { code?: string; field?: string; error?: string };
  assert.equal(body.code, 'INVALID_PROVIDER_REQUEST');
  assert.equal(body.field, 'model');
  assert.match(String(body.error), /not allowed/i);
});
