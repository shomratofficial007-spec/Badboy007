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
      { providerId: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' },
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

test('provider model proxy keeps only Cloudflare text generation chat models and derives capabilities', async () => {
  globalThis.fetch = async () => Response.json({
    result: [
      {
        name: "@cf/meta/llama-chat",
        id: "chat-1",
        task: { id: "task-chat", name: "Text Generation" },
        architecture: { modality: "text+image" },
      },
      {
        name: "@cf/meta/vision-chat",
        id: "chat-2",
        task: { id: "task-chat", name: "Text Generation" },
        input_modalities: ["text", "vision"],
      },
      {
        name: "@cf/meta/caps-text",
        id: "chat-3",
        task: { id: "task-chat", name: "Text Generation" },
        capabilities: { text: true },
      },
      {
        name: "@cf/meta/caps-tools",
        id: "chat-4",
        task: { id: "task-chat", name: "Text Generation" },
        capabilities: { tools: true },
      },
      {
        name: "@cf/meta/caps-tool-calling",
        id: "chat-5",
        task: { id: "task-chat", name: "Text Generation" },
        capabilities: { tool_calling: true, image: true },
      },
      {
        name: "@cf/meta/caps-fn",
        id: "chat-6",
        task: { id: "task-chat", name: "Text Generation" },
        capabilities: { function_calling: true, vision: true },
      },
      {
        name: "@cf/meta/supports-bools",
        id: "chat-7",
        task: { id: "task-chat", name: "Text Generation" },
        supports_vision: true,
        supports_tools: true,
      },
      {
        name: "@cf/meta/no-supports",
        id: "chat-8",
        task: { id: "task-chat", name: "Text Generation" },
        supports_vision: false,
        supports_tools: false,
      },
      {
        name: "@cf/baai/bge-base-en-v1.5",
        id: "embed-1",
        task: { id: "task-embed", name: "Text Embeddings" },
      },
      {
        name: "@cf/stabilityai/stable-diffusion",
        id: "image-1",
        task: { id: "task-image", name: "Text-to-Image" },
      },
      { name: "@cf/meta/no-task", id: "no-task-1" },
      { name: "@cf/meta/invalid-task", id: "bad-task-1", task: "Text Generation" },
    ],
  });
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
    assert.deepEqual(await response.json(), {
      data: [
        { id: "@cf/meta/caps-fn", capabilities: ["vision", "tool"] },
        { id: "@cf/meta/caps-text", capabilities: ["text"] },
        { id: "@cf/meta/caps-tool-calling", capabilities: ["vision", "tool"] },
        { id: "@cf/meta/caps-tools", capabilities: ["tool"] },
        { id: "@cf/meta/llama-chat", capabilities: ["text", "vision"] },
        { id: "@cf/meta/no-supports", capabilities: ["text"] },
        { id: "@cf/meta/supports-bools", capabilities: ["vision", "tool"] },
        { id: "@cf/meta/vision-chat", capabilities: ["text", "vision"] },
      ],
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider model proxy accepts Cloudflare data-array envelopes and rejects malformed catalogs', async () => {
  globalThis.fetch = async () => Response.json({
    data: [{ id: "@cf/data-format/model", task: { name: "Text Generation" } }],
  });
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
    assert.deepEqual(await response.json(), { data: [{ id: "@cf/data-format/model" }] });
  } finally {
    globalThis.fetch = originalFetch;
  }

  for (const payload of [{ result: "not-an-array" }, { data: "not-an-array" }]) {
    globalThis.fetch = async () => Response.json(payload);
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
      assert.equal(response.status, 502);
      assert.equal(await responseCode(response), "INVALID_PROVIDER_MODELS");
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  globalThis.fetch = async () => Response.json({ result: [] });
  try {
    const response = await handleProviderModelsProxy(
      new Request("https://worker.example/api/assistant/provider-models", {
        method: "POST",
        headers: { "X-Provider-Key": "test-provider-key" },
      }),
      { providerId: "groq", baseUrl: "https://api.groq.com/openai/v1" },
    );
    assert.equal(response.status, 502);
    assert.equal(await responseCode(response), "INVALID_PROVIDER_MODELS");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider model proxy rejects Cloudflare base URLs that are not AI account endpoints', async () => {
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return Response.json({ result: [] });
  };
  try {
    const response = await handleProviderModelsProxy(
      new Request("https://worker.example/api/assistant/provider-models", {
        method: "POST",
        headers: { "X-Provider-Key": "test-provider-key" },
      }),
      {
        providerId: "cloudflare",
        baseUrl: "https://api.cloudflare.com/client/v4/accounts/test-account/ai",
      },
    );
    assert.equal(response.status, 400);
    assert.equal(await responseCode(response), "INVALID_PROVIDER_REQUEST");
    assert.equal(upstreamCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider model proxy validates requests and maps upstream failures safely', async () => {
  const request = new Request("https://worker.example/api/assistant/provider-models", {
    method: "POST",
    headers: { "X-Provider-Key": "test-provider-key" },
  });
  const body = { providerId: "groq", baseUrl: "https://api.groq.com/openai/v1" };

  const invalidPayload = await handleProviderModelsProxy(request, null);
  assert.equal(invalidPayload.status, 400);
  const missingKey = await handleProviderModelsProxy(
    new Request("https://worker.example/api/assistant/provider-models", { method: "POST" }),
    body,
  );
  assert.equal(missingKey.status, 400);

  globalThis.fetch = async () => {
    throw new Error("network down");
  };
  try {
    const unavailable = await handleProviderModelsProxy(request, body);
    assert.equal(unavailable.status, 502);
    assert.equal(await responseCode(unavailable), "PROVIDER_UNAVAILABLE");
  } finally {
    globalThis.fetch = originalFetch;
  }

  globalThis.fetch = async () => new Response(null, { status: 302, headers: { Location: "https://evil.example/" } });
  try {
    const redirected = await handleProviderModelsProxy(request, body);
    assert.equal(redirected.status, 502);
    assert.equal(await responseCode(redirected), "PROVIDER_REDIRECT_BLOCKED");
  } finally {
    globalThis.fetch = originalFetch;
  }

  for (const [upstreamStatus, expectedStatus] of [[429, 429], [500, 502], [404, 404]] as const) {
    globalThis.fetch = async () => new Response("failed", { status: upstreamStatus });
    try {
      const failed = await handleProviderModelsProxy(request, body);
      assert.equal(failed.status, expectedStatus);
      assert.equal(await responseCode(failed), "PROVIDER_REQUEST_FAILED");
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  globalThis.fetch = async () => new Response("not-json", { status: 200, headers: { "Content-Type": "text/plain" } });
  try {
    const badJson = await handleProviderModelsProxy(request, body);
    assert.equal(badJson.status, 502);
    assert.equal(await responseCode(badJson), "INVALID_PROVIDER_MODELS");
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
