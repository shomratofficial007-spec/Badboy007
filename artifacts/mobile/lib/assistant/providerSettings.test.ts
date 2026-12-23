import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createProviderKeyStore } from './providerSettingsCore';

let secureStoreAvailable = true;
const secureValues = new Map<string, string>();
const keyStore = createProviderKeyStore({
  isAvailableAsync: async () => secureStoreAvailable,
  setItemAsync: async (key, value) => { if (!/^[A-Za-z0-9._-]+$/.test(key)) throw new Error('Invalid key provided to SecureStore.'); secureValues.set(key, value); },
  getItemAsync: async (key) => secureValues.get(key) ?? null,
  deleteItemAsync: async (key) => { secureValues.delete(key); },
});

let ownerToken: string | null = 'owner-token-test';
let providerResponse: Response = new Response(JSON.stringify({
  data: [{ id: 'model-z' }, { id: 'model-a' }, { id: 'model-a' }, { id: 'bad model' }, { id: 42 }],
}), { status: 200, headers: { 'Content-Type': 'application/json' } });
let providerRequest: { url: string; init?: RequestInit } | null = null;

mock.module('expo-secure-store', {
  namedExports: {
    isAvailableAsync: async () => secureStoreAvailable,
    setItemAsync: async (key: string, value: string) => { if (!/^[A-Za-z0-9._-]+$/.test(key)) throw new Error('Invalid key provided to SecureStore.'); secureValues.set(key, value); },
    getItemAsync: async (key: string) => secureValues.get(key) ?? null,
    deleteItemAsync: async (key: string) => { secureValues.delete(key); },
  },
});
mock.module('expo/fetch', {
  namedExports: {
    fetch: async (input: string | URL, init?: RequestInit) => {
      providerRequest = { url: String(input), init };
      return providerResponse;
    },
  },
});
mock.module('./ownerJsonRequest', {
  namedExports: { apiUrl: (path: string) => 'https://worker.example/api' + path },
});
mock.module('./ownerAuth', {
  namedExports: { getOwnerToken: async () => ownerToken },
});

const providerSettingsPromise = import('./providerSettings');

test('stores provider API keys only through the secure storage adapter', async () => {
  secureStoreAvailable = true;
  await keyStore.save('groq', '  secret-provider-key  ');
  assert.ok([...secureValues.keys()].every((key) => /^[A-Za-z0-9._-]+$/.test(key)), 'SecureStore keys must use only supported characters');
  assert.equal(await keyStore.get('groq'), 'secret-provider-key');
  await keyStore.delete('groq');
  assert.equal(await keyStore.get('groq'), null);
});

test('rejects empty, oversized and multiline provider keys', async () => {
  await assert.rejects(() => keyStore.save('groq', '  '));
  await assert.rejects(() => keyStore.save('groq', 'key\nwith-line-break'));
  await assert.rejects(() => keyStore.save('groq', 'x'.repeat(4097)));
});

test('refuses provider key writes and deletes when secure storage is unavailable', async () => {
  secureStoreAvailable = false;
  await assert.rejects(() => keyStore.save('groq', 'secret'));
  assert.equal(await keyStore.get('groq'), null);
  await assert.rejects(() => keyStore.delete('groq'));
  secureStoreAvailable = true;
});

test('fetchProviderModels sends owner auth and the selected provider key through the Worker', async () => {
  const { fetchProviderModels } = await providerSettingsPromise;
  ownerToken = 'owner-token-test';
  providerRequest = null;
  providerResponse = new Response(JSON.stringify({
    data: [{ id: 'model-z' }, { id: 'model-a' }, { id: 'model-a' }, { id: 'bad model' }, { id: 42 }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  const models = await fetchProviderModels('https://api.groq.com/openai/v1', 'provider-key', 'groq');
  assert.deepEqual(models, ['model-a', 'model-z']);
  assert.equal(providerRequest?.url, 'https://worker.example/api/assistant/provider-models');
  const headers = new Headers(providerRequest?.init?.headers);
  assert.equal(headers.get('Authorization'), 'Bearer owner-token-test');
  assert.equal(headers.get('X-Provider-Key'), 'provider-key');
  assert.equal(headers.get('Content-Type'), 'application/json');
  assert.deepEqual(JSON.parse(String(providerRequest?.init?.body)), {
    providerId: 'groq',
    baseUrl: 'https://api.groq.com/openai/v1',
  });
});

test('fetchProviderModelEntries parses real capabilities and defaults missing metadata to text', async () => {
  const { fetchProviderModelEntries } = await providerSettingsPromise;
  ownerToken = 'owner-token-test';
  providerResponse = new Response(JSON.stringify({
    data: [
      { id: 'model-b', capabilities: ['text', 'vision', 'tool'] },
      { id: 'model-a' },
      { id: 'model-c', capabilities: ['unknown'] },
    ],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  const entries = await fetchProviderModelEntries('https://openrouter.ai/api/v1', 'provider-key', 'openrouter');
  assert.deepEqual(entries, [
    { id: 'model-a', capabilities: ['text'] },
    { id: 'model-b', capabilities: ['text', 'vision', 'tool'] },
    { id: 'model-c', capabilities: ['text'] },
  ]);
});

test('fetchProviderModelEntries keeps Cloudflare @ model IDs and drops retired model IDs', async () => {
  const {
    fetchProviderModelEntries,
    isBannedProviderModelId,
    isValidProviderModelId,
  } = await providerSettingsPromise;
  ownerToken = 'owner-token-test';
  const retiredModel = ['g', 'pt-4o'].join('');
  providerResponse = new Response(JSON.stringify({
    data: [
      { id: '@cf/meta/llama-3.1-8b-instruct', capabilities: ['text', 'tool'] },
      { id: retiredModel, capabilities: ['text'] },
      { id: 'model with space' },
      { id: 42 },
    ],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  const entries = await fetchProviderModelEntries(
    'https://api.cloudflare.com/client/v4/accounts/test-account/ai/v1',
    'provider-key',
    'cloudflare',
  );
  assert.deepEqual(entries, [
    { id: '@cf/meta/llama-3.1-8b-instruct', capabilities: ['text', 'tool'] },
  ]);
  assert.equal(isValidProviderModelId('@cf/meta/llama-3.1-8b-instruct'), true);
  assert.equal(isValidProviderModelId(''), false);
  assert.equal(isValidProviderModelId('model with space'), false);
  assert.equal(isValidProviderModelId(42), false);
  assert.equal(isValidProviderModelId(retiredModel), false);
  assert.equal(isBannedProviderModelId(retiredModel), true);
  assert.equal(isBannedProviderModelId('qwen/qwen3.8-27b'), false);
  assert.equal(isBannedProviderModelId(42), false);
});

test('fetchProviderModels rejects empty keys and missing owner sessions before network access', async () => {
  const { fetchProviderModels } = await providerSettingsPromise;
  providerRequest = null;
  ownerToken = 'owner-token-test';
  await assert.rejects(() => fetchProviderModels('https://api.groq.com/openai/v1', '  ', 'groq'), /প্রথমে API Key/);
  assert.equal(providerRequest, null);
  ownerToken = null;
  await assert.rejects(() => fetchProviderModels('https://api.groq.com/openai/v1', 'provider-key', 'groq'), /Owner login is required/);
  assert.equal(providerRequest, null);
});

test('fetchProviderModels reports Worker errors and rejects invalid model payloads', async () => {
  const { fetchProviderModels } = await providerSettingsPromise;
  ownerToken = 'owner-token-test';
  providerResponse = new Response(JSON.stringify({ error: 'Provider unavailable' }), {
    status: 502,
    headers: { 'Content-Type': 'application/json' },
  });
  // One call only: the mock returns the same Response object, whose body can
  // be consumed once (a second call reads an already-consumed body and falls
  // back to the generic HTTP error — the duplicate block this replaces).
  await assert.rejects(
    () => fetchProviderModels('https://api.groq.com/openai/v1', 'provider-key', 'groq'),
    /Provider unavailable/,
  );

  providerResponse = new Response(JSON.stringify({ models: [] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(
    () => fetchProviderModels('https://api.groq.com/openai/v1', 'provider-key', 'groq'),
    /Groq-compatible \/models response/,
  );
});

test('Local OmniRoute API keys stay in SecureStore and are rejected when storage is unavailable', async () => {
  const { saveLocalOmniRouteApiKey, getLocalOmniRouteApiKey, deleteLocalOmniRouteApiKey } = await providerSettingsPromise;
  secureStoreAvailable = true;
  secureValues.clear();
  await saveLocalOmniRouteApiKey('  local-router-secret  ');
  assert.equal(secureValues.get('badboy-ai-local-omniroute-key-v1'), 'local-router-secret');
  assert.equal(await getLocalOmniRouteApiKey(), 'local-router-secret');
  await assert.rejects(() => saveLocalOmniRouteApiKey('local\nkey'));
  secureStoreAvailable = false;
  assert.equal(await getLocalOmniRouteApiKey(), null);
  await assert.rejects(() => saveLocalOmniRouteApiKey('local-router-secret'));
  await assert.rejects(() => deleteLocalOmniRouteApiKey());
  secureStoreAvailable = true;
  await deleteLocalOmniRouteApiKey();
  assert.equal(await getLocalOmniRouteApiKey(), null);
});

test('provider API key helpers persist and remove keys through SecureStore', async () => {
  const { saveProviderApiKey, getProviderApiKey, deleteProviderApiKey } = await providerSettingsPromise;
  secureStoreAvailable = true;
  secureValues.clear();
  await saveProviderApiKey('groq', '  persisted-provider-key  ');
  assert.ok([...secureValues.keys()].every((key) => /^[A-Za-z0-9._-]+$/.test(key)), 'provider helper must use SecureStore-compatible key names');
  assert.equal(await getProviderApiKey('groq'), 'persisted-provider-key');
  await deleteProviderApiKey('groq');
  assert.equal(await getProviderApiKey('groq'), null);
});

test('provider API key lookup keeps custom proxy keys scoped to their saved endpoint', async () => {
  const { saveProviderApiKey, getProviderApiKey, deleteProviderApiKey } = await providerSettingsPromise;
  secureStoreAvailable = true;
  secureValues.clear();
  await saveProviderApiKey('groq', 'proxy-key', 'https://proxy.example.com/v1');
  assert.equal(await getProviderApiKey('groq'), 'proxy-key');
  assert.equal(await getProviderApiKey('groq', 'https://proxy.example.com/v1/'), 'proxy-key');
  assert.equal(await getProviderApiKey('groq', 'https://api.groq.com/openai/v1'), null);

  // A legacy key saved without an endpoint marker belongs only to the
  // provider's official preset URL, never to a custom proxy.
  await deleteProviderApiKey('groq');
  await saveProviderApiKey('groq', 'legacy-official-key');
  assert.equal(await getProviderApiKey('groq', 'https://api.groq.com/openai/v1'), 'legacy-official-key');
  assert.equal(await getProviderApiKey('groq', 'https://proxy.example.com/v1'), null);
  assert.equal(await getProviderApiKey('cloudflare', 'https://api.cloudflare.com/client/v4/accounts/acc/ai/v1'), null);
  secureValues.set('badboy-ai-provider-key-v1-cloudflare', 'legacy-cloudflare-key');
  assert.equal(await getProviderApiKey('cloudflare', 'https://api.cloudflare.com/client/v4/accounts/acc/ai/v1'), null);

  // An invalid endpoint must not overwrite a saved key or clear its marker.
  await saveProviderApiKey('groq', 'official-key', 'https://api.groq.com/openai/v1');
  await assert.rejects(() => saveProviderApiKey('groq', 'bad-ep-key', 'http://insecure.example.com/v1'), /HTTPS/);
  assert.equal(await getProviderApiKey('groq', 'https://api.groq.com/openai/v1'), 'official-key');
  assert.equal(await getProviderApiKey('groq', 'https://proxy.example.com/v1'), null);
  await deleteProviderApiKey('groq');
  assert.equal(secureValues.has('badboy-ai-provider-base-v1-groq'), false);
});


test('provider presets include the additional Groq-compatible providers from PR #113', async () => {
  const { AI_PROVIDER_PRESETS } = await providerSettingsPromise;
  const ids = AI_PROVIDER_PRESETS.map((provider) => provider.id);
  for (const id of ['cerebras', 'sambanova', 'mistral', 'cloudflare', 'cohere', 'nvidia'] as const) {
    assert.ok(ids.includes(id), 'missing provider preset: ' + id);
  }
  assert.equal(AI_PROVIDER_PRESETS.find((provider) => provider.id === 'cloudflare')?.baseUrl, '');
  assert.equal(AI_PROVIDER_PRESETS.find((provider) => provider.id === 'groq')?.baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(AI_PROVIDER_PRESETS.find((provider) => provider.id === 'gemini')?.baseUrl, 'https://generativelanguage.googleapis.com/v1beta/openai');
  assert.ok(!ids.includes('openai' as never), 'retired OpenAI provider preset must not exist');
});
