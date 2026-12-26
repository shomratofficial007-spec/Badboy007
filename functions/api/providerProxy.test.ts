import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleProviderChatProxy, handleProviderModelsProxy } from './providerProxy.ts';

const originalFetch = globalThis.fetch;

async function responseCode(response: Response): Promise<unknown> {
  const body = await response.json() as { code?: unknown };
  return body.code;
}

test('provider model proxy accepts the additional public Groq-compatible providers', async () => {
  const requested: Array<{ url: string; authorization: string | null }> = [];
  globalThis.fetch = async (input, init) => {
    requested.push({
      url: String(input),
      authorization: new Headers(init?.headers).get('Authorization'),
    });
    return Response.json({ data: [{ id: 'provider-model' }] });
  };

  const providers = [
    ['cerebras', 'https://api.cerebras.ai/v1'],
    ['sambanova', 'https://api.sambanova.ai/v1'],
    ['mistral', 'https://api.mistral.ai/v1'],
  ] as const;

  try {
    for (const [providerId, baseUrl] of providers) {
      const request = new Request('https://worker.example/api/assistant/provider-models', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'test-provider-key' },
      });
      const response = await handleProviderModelsProxy(request, { providerId, baseUrl });
      assert.equal(response.status, 200, providerId + ' should be accepted');
      assert.deepEqual(await response.json(), { data: [{ id: 'provider-model' }] });
    }

    assert.deepEqual(requested.map((item) => item.url), providers.map(([, baseUrl]) => baseUrl + '/models'));
    assert.ok(requested.every((item) => item.authorization === 'Bearer test-provider-key'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider model proxy continues to reject unsupported provider identifiers', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return Response.json({ data: [] });
  };
  try {
    const response = await handleProviderModelsProxy(
      new Request('https://worker.example/api/assistant/provider-models', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'test-provider-key' },
      }),
      { providerId: 'omniroute', baseUrl: 'https://router.example/v1' },
    );
    assert.equal(response.status, 400);
    assert.equal(upstreamCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider model proxy extracts verified capability tags when upstream metadata exists', async () => {
  globalThis.fetch = async () => Response.json({
    data: [
      {
        id: 'vision-tool-model',
        architecture: { input_modalities: ['text', 'image'] },
        supported_parameters: ['temperature', 'tools'],
      },
      {
        id: 'plain-model',
      },
      {
        id: 'cap-object-model',
        capabilities: { vision: true, tools: false },
      },
    ],
  });
  try {
    const response = await handleProviderModelsProxy(
      new Request('https://worker.example/api/assistant/provider-models', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'test-provider-key' },
      }),
      { providerId: 'groq', baseUrl: 'https://api.groq.com/openai/v1' },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      data: [
        { id: 'cap-object-model', capabilities: ['vision'] },
        { id: 'plain-model' },
        { id: 'vision-tool-model', capabilities: ['text', 'vision', 'tool'] },
      ],
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider model proxy uses the Cloudflare Workers AI model search endpoint and normalizes result rows', async () => {
  const requests: Array<{ url: string; authorization: string | null }> = [];
  const retiredModel = ["@cf/openai/", "g", "pt-oss-120b"].join("");
  globalThis.fetch = async (input, init) => {
    requests.push({
      url: String(input),
      authorization: new Headers(init?.headers).get("Authorization"),
    });
    return Response.json({
      success: true,
      result: [
        {
          name: "@cf/meta/llama-3.1-8b-instruct",
          id: "uuid-1",
          task: { id: "task-chat", name: "Text Generation" },
          architecture: { input_modalities: ["text"] },
          supported_parameters: ["tools"],
        },
        { id: "@cf/fallback/id", task: { id: "task-chat", name: "text generation" } },
        { name: "Display Name Only", id: "@cf/display-fallback", task: { name: "Text Generation" } },
        { name: retiredModel, id: "uuid-banned", task: { name: "Text Generation" } },
        { name: "@cf/meta/llama-3.1-8b-instruct", id: "uuid-duplicate", task: { name: "Text Generation" } },
        { name: "bad model id", id: "bad id", task: { name: "Text Generation" } },
        { name: "@cf/baai/bge-base-en-v1.5", id: "uuid-embedding", task: { name: "Text Embeddings" } },
        { name: "@cf/stabilityai/stable-diffusion", id: "uuid-image", task: { name: "Text-to-Image" } },
        { name: "@cf/meta/no-task", id: "uuid-no-task" },
        "not-an-object",
      ],
    });
  };
  try {
    const response = await handleProviderModelsProxy(
      new Request("https://worker.example/api/assistant/provider-models", {
        method: "POST",
        headers: { "X-Provider-Key": "test-provider-key" },
      }),
      {
        providerId: "cloudflare",
        baseUrl: "https://api.cloudflare.com/client/v4/accounts/test-account/ai/v1",
      },
    );
    assert.equal(response.status, 200);
    assert.equal(requests.length, 1);
    assert.equal(
      requests[0].url,
      "https://api.cloudflare.com/client/v4/accounts/test-account/ai/models/search?task=Text%20Generation",
    );
    assert.equal(requests[0].authorization, "Bearer test-provider-key");
    assert.deepEqual(await response.json(), {
      data: [
        { id: "@cf/display-fallback" },
        { id: "@cf/fallback/id" },
        { id: "@cf/meta/llama-3.1-8b-instruct", capabilities: ["text", "tool"] },
      ],
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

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
    const body = received as { messages?: unknown[]; max_tokens?: number };
    assert.equal(body.messages?.length, 12);
    // Leading system message is retained when truncating (msg-0 role=system).
    assert.equal((body.messages?.[0] as { content?: string })?.content, 'msg-0');
    assert.equal((body.messages?.[0] as { role?: string })?.role, 'system');
    assert.equal((body.messages?.[11] as { content?: string })?.content, 'msg-14');
    assert.equal(body.max_tokens, 4096);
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

test('provider chat proxy rejects blocked hostnames (SSRF guard)', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response('data: [DONE]\n\n', {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  };
  try {
    for (const baseUrl of [
      'https://localhost/v1',
      'https://127.0.0.1/v1',
      'https://api.internal/v1',
      'http://api.example.com/v1',
    ]) {
      const response = await handleProviderChatProxy(
        new Request('https://worker.example/api/assistant/provider-chat', {
          method: 'POST',
          headers: { 'X-Provider-Key': 'test-provider-key' },
        }),
        {
          providerId: 'custom',
          baseUrl,
          model: 'test-model',
          messages: [{ role: 'user', content: 'hello' }],
        },
      );
      assert.equal(response.status, 400, baseUrl);
      const body = await response.json() as { field?: string };
      assert.equal(body.field, 'baseUrl', baseUrl);
    }
    assert.equal(upstreamCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider chat proxy accepts Groq and Gemini official endpoints', async () => {
  const requested: string[] = [];
  globalThis.fetch = async (input) => {
    requested.push(String(input));
    return new Response('data: [DONE]\n\n', {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  };
  try {
    for (const [providerId, baseUrl] of [
      ['groq', 'https://api.groq.com/openai/v1'],
      ['gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    ] as const) {
      const response = await handleProviderChatProxy(
        new Request('https://worker.example/api/assistant/provider-chat', {
          method: 'POST',
          headers: { 'X-Provider-Key': 'test-provider-key' },
        }),
        {
          providerId,
          baseUrl,
          model: 'qwen/qwen3.8-27b',
          messages: [{ role: 'user', content: 'hello' }],
        },
      );
      assert.equal(response.status, 200, providerId);
    }
    assert.deepEqual(requested, [
      'https://api.groq.com/openai/v1/chat/completions',
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider chat proxy accepts @ model IDs and rejects retired model IDs before upstream access', async () => {
  const requested: Array<{ url: string; authorization: string | null; model: string }> = [];
  globalThis.fetch = async (input, init) => {
    const parsed = JSON.parse(String(init?.body)) as { model: string };
    requested.push({
      url: String(input),
      authorization: new Headers(init?.headers).get("Authorization"),
      model: parsed.model,
    });
    return new Response("data: [DONE]\n\n", {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
  };
  try {
    const accepted = await handleProviderChatProxy(
      new Request("https://worker.example/api/assistant/provider-chat", {
        method: "POST",
        headers: { "X-Provider-Key": "cf-api-token" },
      }),
      {
        providerId: "cloudflare",
        baseUrl: "https://api.cloudflare.com/client/v4/accounts/test-account/ai/v1",
        model: "@cf/meta/llama-3.1-8b-instruct",
        messages: [{ role: "user", content: "hello" }],
      },
    );
    assert.equal(accepted.status, 200);
    assert.equal(requested.length, 1);
    assert.equal(
      requested[0].url,
      "https://api.cloudflare.com/client/v4/accounts/test-account/ai/v1/chat/completions",
    );
    assert.equal(requested[0].authorization, "Bearer cf-api-token");
    assert.equal(requested[0].model, "@cf/meta/llama-3.1-8b-instruct");

    const rejected = await handleProviderChatProxy(
      new Request("https://worker.example/api/assistant/provider-chat", {
        method: "POST",
        headers: { "X-Provider-Key": "cf-api-token" },
      }),
      {
        providerId: "cloudflare",
        baseUrl: "https://api.cloudflare.com/client/v4/accounts/test-account/ai/v1",
        model: ["g", "pt-4o"].join(""),
        messages: [{ role: "user", content: "hello" }],
      },
    );
    assert.equal(rejected.status, 400);
    assert.equal(requested.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('additional providers accept Groq-compatible chat completion requests', async () => {
  const requested: Array<{ url: string; authorization: string | null }> = [];
  globalThis.fetch = async (input, init) => {
    requested.push({
      url: String(input),
      authorization: new Headers(init?.headers).get('Authorization'),
    });
    return new Response('data: [DONE]\n\n', {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  };
  const providers = [
    ['cohere', 'https://api.cohere.ai/compatibility/v1'],
    ['nvidia', 'https://integrate.api.nvidia.com/v1'],
    ['cloudflare', 'https://api.cloudflare.com/client/v4/accounts/test-account/ai/v1'],
  ] as const;
  try {
    for (const [providerId, baseUrl] of providers) {
      const response = await handleProviderChatProxy(
        new Request('https://worker.example/api/assistant/provider-chat', {
          method: 'POST',
          headers: { 'X-Provider-Key': 'test-provider-key' },
        }),
        {
          providerId,
          baseUrl,
          model: 'test-model',
          messages: [{ role: 'user', content: 'hello' }],
        },
      );
      assert.equal(response.status, 200, providerId + ' should accept chat completion requests');
      assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
    }
    assert.deepEqual(requested.map((item) => item.url), providers.map(([, baseUrl]) => baseUrl + '/chat/completions'));
    assert.ok(requested.every((item) => item.authorization === 'Bearer test-provider-key'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('readUpstreamErrorDetail handles split UTF-8 chunks and truncated JSON bodies', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const utf8Bytes = new TextEncoder().encode(JSON.stringify({ error: { message: 'অনুমতি নেই' } }));
    const splitAt = utf8Bytes.indexOf(0xe0) + 1; // split inside multi-byte Bengali character
    globalThis.fetch = async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(utf8Bytes.subarray(0, splitAt));
        controller.enqueue(utf8Bytes.subarray(splitAt));
        controller.close();
      },
    }), { status: 400, headers: { 'Content-Type': 'application/json' } });

    const utf8Res = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'k' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'hi' }],
      },
    );
    const utf8Body = await utf8Res.json() as { error: string };
    assert.equal(utf8Res.status, 400);
    assert.ok(utf8Body.error.includes('অনুমতি নেই'), utf8Body.error);
    assert.ok(!utf8Body.error.includes('\uFFFD'), utf8Body.error);

    const longJson = JSON.stringify({
      error: { message: 'Model quota exceeded', details: 'x'.repeat(500) },
    });
    globalThis.fetch = async () => new Response(longJson, {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
    const longRes = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'k' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'hi' }],
      },
    );
    const longBody = await longRes.json() as { error: string };
    assert.equal(longRes.status, 400);
    assert.equal(longBody.error, 'Provider request failed (HTTP 400): Model quota exceeded');

    const escapedJson = '{"error":{"code":400},"message":"Bad\\n\\"model\\"","details":"' + 'y'.repeat(500) + '"}';
    globalThis.fetch = async () => new Response(escapedJson, {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
    const escapedRes = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'k' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'hi' }],
      },
    );
    const escapedBody = await escapedRes.json() as { error: string };
    assert.equal(escapedBody.error, 'Provider request failed (HTTP 400): Bad\n"model"');

    const noKeyJson = '{"error":{"code":400},"details":"' + 'z'.repeat(500) + '"}';
    globalThis.fetch = async () => new Response(noKeyJson, {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
    const noKeyRes = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'k' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'hi' }],
      },
    );
    const noKeyBody = await noKeyRes.json() as { error: string };
    assert.ok(noKeyBody.error.startsWith('Provider request failed (HTTP 400): {"error":{"code":400}'));

    const priorityJson = '{"message":"Bad request","error":"API quota exhausted","details":"' + 'q'.repeat(500) + '"}';
    globalThis.fetch = async () => new Response(priorityJson, {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
    const priorityRes = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'k' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'hi' }],
      },
    );
    const priorityBody = await priorityRes.json() as { error: string };
    assert.equal(priorityBody.error, 'Provider request failed (HTTP 400): API quota exhausted');

    const nestedDetailsJson = '{"error":{"details":{"message":"Validation failed"}},"message":"Select a supported model","extra":"' + 'd'.repeat(500) + '"}';
    globalThis.fetch = async () => new Response(nestedDetailsJson, {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
    const nestedDetailsRes = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'k' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'hi' }],
      },
    );
    const nestedDetailsBody = await nestedDetailsRes.json() as { error: string };
    assert.equal(nestedDetailsBody.error, 'Provider request failed (HTTP 400): Select a supported model');

    const braceInMsgJson = '{"error":{"message":"Invalid filter {model}: select a supported model"},"details":"' + 'b'.repeat(500) + '"}';
    globalThis.fetch = async () => new Response(braceInMsgJson, {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
    const braceInMsgRes = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'k' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'hi' }],
      },
    );
    const braceInMsgBody = await braceInMsgRes.json() as { error: string };
    assert.equal(braceInMsgBody.error, 'Provider request failed (HTTP 400): Invalid filter {model}: select a supported model');

    // error array must not mask top-level message (matches full JSON.parse path)
    const arrayMasksJson = '{"error":["invalid_model"],"message":"Select a supported model","extra":"' + 'x'.repeat(500) + '"}';
    globalThis.fetch = async () => new Response(arrayMasksJson, {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
    const arrayMasksRes = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'k' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'hi' }],
      },
    );
    const arrayMasksBody = await arrayMasksRes.json() as { error: string };
    assert.equal(arrayMasksBody.error, 'Provider request failed (HTTP 400): Select a supported model');

    // top-level message must beat error-array object.message (match full JSON.parse)
    const arrayVsTopJson = '{"error":[{"message":"array side"}],"message":"Choose a supported model","pad":"' + 'p'.repeat(500) + '"}';
    globalThis.fetch = async () => new Response(arrayVsTopJson, {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
    const arrayVsTopRes = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'k' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'hi' }],
      },
    );
    const arrayVsTopBody = await arrayVsTopRes.json() as { error: string };
    assert.equal(arrayVsTopBody.error, 'Provider request failed (HTTP 400): Choose a supported model');

    // unicode escape in truncated JSON must decode (\\u00e9 → é)
    const unicodeJson = '{"error":"Model \\u00e9 unavailable","pad":"' + 'u'.repeat(500) + '"}';
    globalThis.fetch = async () => new Response(unicodeJson, {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
    const unicodeRes = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'k' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'hi' }],
      },
    );
    const unicodeBody = await unicodeRes.json() as { error: string };
    assert.equal(unicodeBody.error, 'Provider request failed (HTTP 400): Model é unavailable');

    // object message inside error array preferred over string instruction entries
    const arrayObjJson = '{"error":[{"message":"real error"},"instruction"],"pad":"' + 'y'.repeat(500) + '"}';
    globalThis.fetch = async () => new Response(arrayObjJson, {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
    const arrayObjRes = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'k' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'hi' }],
      },
    );
    const arrayObjBody = await arrayObjRes.json() as { error: string };
    assert.equal(arrayObjBody.error, 'Provider request failed (HTTP 400): real error');

    // string-only error array is last-resort fallback when no better field exists
    const arrayOnlyJson = '{"error":["provider instruction","real error message"],"pad":"' + 'z'.repeat(500) + '"}';
    globalThis.fetch = async () => new Response(arrayOnlyJson, {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
    const arrayOnlyRes = await handleProviderChatProxy(
      new Request('https://worker.example/api/assistant/provider-chat', {
        method: 'POST',
        headers: { 'X-Provider-Key': 'k' },
      }),
      {
        providerId: 'groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: 'hi' }],
      },
    );
    const arrayOnlyBody = await arrayOnlyRes.json() as { error: string };
    assert.equal(arrayOnlyBody.error, 'Provider request failed (HTTP 400): real error message');

    // error array object where another field precedes message (Devin #254 PRRT_kwDOVbpNYc7JFaDe)
    const arrayObjAfterCodeCases = [
      {
        body: '{"error":[{"code":"unsupported_model","message":"Choose a supported model"}],"pad":"' + 'a'.repeat(500) + '"}',
        expected: 'Provider request failed (HTTP 400): Choose a supported model',
      },
      {
        body: '{"error":[{"code":"unsupported_model","details":{"message":"wrong"},"message":"Direct entry message"}],"pad":"' + 'b'.repeat(500) + '"}',
        expected: 'Provider request failed (HTTP 400): Direct entry message',
      },
      {
        body: '{"error":[{"code":"unsupported_model","message":"array fallback"}],"message":"Top guidance","pad":"' + 'c'.repeat(500) + '"}',
        expected: 'Provider request failed (HTTP 400): Top guidance',
      },
      {
        body: '{"error":{"items":["not-a-key"],"code":400,"message":"Object message after array"},"pad":"' + 'd'.repeat(500) + '"}',
        expected: 'Provider request failed (HTTP 400): Object message after array',
      },
    ];
    for (const tc of arrayObjAfterCodeCases) {
      globalThis.fetch = async () => new Response(tc.body, {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
      const res = await handleProviderChatProxy(
        new Request('https://worker.example/api/assistant/provider-chat', {
          method: 'POST',
          headers: { 'X-Provider-Key': 'k' },
        }),
        {
          providerId: 'groq',
          baseUrl: 'https://api.groq.com/openai/v1',
          model: 'llama-3.3-70b-versatile',
          messages: [{ role: 'user', content: 'hi' }],
        },
      );
      const parsed = await res.json() as { error: string };
      assert.equal(parsed.error, tc.expected);
    }

    // Last non-empty error[] object message wins; empty/null later entries keep prior (Devin #254)
    const lastArrayObjMsgCases = [
      {
        body: '{"error":[{"message":"generic"},{"message":"real final error"}],"pad":"' + 'x'.repeat(500) + '"}',
        expected: 'Provider request failed (HTTP 400): real final error',
      },
      {
        body: '{"error":[{"message":"first"},{"message":""}],"pad":"' + 'y'.repeat(500) + '"}',
        expected: 'Provider request failed (HTTP 400): first',
      },
      {
        body: '{"error":[{"message":"first"},null],"pad":"' + 'z'.repeat(500) + '"}',
        expected: 'Provider request failed (HTTP 400): first',
      },
      {
        body: '{"error":["string-only-fallback"],"pad":"' + 'w'.repeat(500) + '"}',
        expected: 'Provider request failed (HTTP 400): string-only-fallback',
      },
    ];
    for (const tc of lastArrayObjMsgCases) {
      globalThis.fetch = async () => new Response(tc.body, {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
      const res = await handleProviderChatProxy(
        new Request('https://worker.example/api/assistant/provider-chat', {
          method: 'POST',
          headers: { 'X-Provider-Key': 'k' },
        }),
        {
          providerId: 'groq',
          baseUrl: 'https://api.groq.com/openai/v1',
          model: 'llama-3.3-70b-versatile',
          messages: [{ role: 'user', content: 'hi' }],
        },
      );
      const parsed = await res.json() as { error: string };
      assert.equal(parsed.error, tc.expected, tc.body.slice(0, 80));
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('upstream 401/403 authentication errors stay provider key errors, not owner login errors', async () => {
  // Mirrors isOwnerLoginRequiredError() in artifacts/mobile/lib/assistant/ownerAuth.ts;
  // a rejected provider key must never trigger the app's owner-login/sign-out action.
  const ownerLoginRequiredPattern =
    /owner login is required|owner (?:token|authentication).*?(?:invalid|expired|required|401)|(?:401|403).*?(?:owner|auth)/i;
  const cases = [
    {
      status: 401,
      body: JSON.stringify({ error: { code: 401, message: 'Request had invalid authentication credentials.' } }),
      detail: 'Request had invalid authentication credentials.',
    },
    {
      status: 403,
      body: JSON.stringify({ error: { message: 'authentication failed for this provider key' } }),
      detail: 'authentication failed for this provider key',
    },
  ];
  try {
    for (const tc of cases) {
      globalThis.fetch = async () => new Response(tc.body, {
        status: tc.status,
        headers: { 'Content-Type': 'application/json' },
      });
      const res = await handleProviderChatProxy(
        new Request('https://worker.example/api/assistant/provider-chat', {
          method: 'POST',
          headers: { 'X-Provider-Key': 'k' },
        }),
        {
          providerId: 'groq',
          baseUrl: 'https://api.groq.com/openai/v1',
          model: 'llama-3.3-70b-versatile',
          messages: [{ role: 'user', content: 'hi' }],
        },
      );
      const body = await res.json() as { code?: string; error?: string; upstreamStatus?: number };
      assert.equal(res.status, tc.status);
      assert.equal(body.code, 'PROVIDER_REQUEST_FAILED');
      assert.equal(body.upstreamStatus, tc.status);
      assert.ok(String(body.error).includes(tc.detail), String(body.error));
      assert.equal(ownerLoginRequiredPattern.test(String(body.error)), false, String(body.error));
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Only the app's own auth/session errors still match the owner-login classifier.
  assert.equal(ownerLoginRequiredPattern.test('Owner login is required. Enter your Badboy Owner Token to continue.'), true);
  assert.equal(ownerLoginRequiredPattern.test('Owner authentication failed (HTTP 401).'), true);
});
