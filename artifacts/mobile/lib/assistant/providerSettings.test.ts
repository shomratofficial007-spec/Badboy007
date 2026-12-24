import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createProviderKeyStore } from './providerSettingsCore';

let secureStoreAvailable = true;
let failNextSecureSet: string | null = null;
let failNextSecureDelete: string | null = null;
const secureValues = new Map<string, string>();
let pauseSecureReadAfterSnapshot: ((key: string) => Promise<void>) | null = null;
async function mockGetItemAsync(key: string): Promise<string | null> {
  const value = secureValues.get(key) ?? null;
  if (pauseSecureReadAfterSnapshot) {
    const hook = pauseSecureReadAfterSnapshot;
    pauseSecureReadAfterSnapshot = null;
    await hook(key);
  }
  return value;
}
async function mockSetItemAsync(key: string, value: string) {
  if (!/^[A-Za-z0-9._-]+$/.test(key)) throw new Error('Invalid key provided to SecureStore.');
  if (failNextSecureSet) {
    const message = failNextSecureSet;
    failNextSecureSet = null;
    throw new Error(message);
  }
  secureValues.set(key, value);
}
async function mockDeleteItemAsync(key: string) {
  if (failNextSecureDelete) {
    const message = failNextSecureDelete;
    failNextSecureDelete = null;
    throw new Error(message);
  }
  secureValues.delete(key);
}
const keyStore = createProviderKeyStore({
  isAvailableAsync: async () => secureStoreAvailable,
  setItemAsync: mockSetItemAsync,
  getItemAsync: mockGetItemAsync,
  deleteItemAsync: mockDeleteItemAsync,
});

let ownerToken: string | null = 'owner-token-test';
let providerResponse: Response = new Response(JSON.stringify({
  data: [{ id: 'model-z' }, { id: 'model-a' }, { id: 'model-a' }, { id: 'bad model' }, { id: 42 }],
}), { status: 200, headers: { 'Content-Type': 'application/json' } });
let providerRequest: { url: string; init?: RequestInit } | null = null;

mock.module('expo-secure-store', {
  namedExports: {
    isAvailableAsync: async () => secureStoreAvailable,
    setItemAsync: mockSetItemAsync,
    getItemAsync: mockGetItemAsync,
    deleteItemAsync: mockDeleteItemAsync,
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

  const entries = await fetchProviderModelEntries('https://api.groq.com/openai/v1', 'provider-key', 'groq');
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
  assert.equal(await getProviderApiKey('groq'), null);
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


test('failed provider key save leaves the previous key and endpoint pair untouched', async () => {
  const { saveProviderApiKey, getProviderApiKey, deleteProviderApiKey } = await providerSettingsPromise;
  secureStoreAvailable = true;
  secureValues.clear();
  await saveProviderApiKey('groq', 'old-proxy-key', 'https://old-proxy.example.com/v1');
  assert.equal(await getProviderApiKey('groq', 'https://old-proxy.example.com/v1'), 'old-proxy-key');

  failNextSecureSet = 'SecureStore write failed';
  await assert.rejects(
    () => saveProviderApiKey('groq', 'new-proxy-key', 'https://new-proxy.example.com/v1'),
    /SecureStore write failed/,
  );

  // The whole credential write failed, so the old key still belongs only to
  // the old proxy and the new key was never stored anywhere.
  assert.equal(await getProviderApiKey('groq', 'https://old-proxy.example.com/v1'), 'old-proxy-key');
  assert.equal(await getProviderApiKey('groq', 'https://new-proxy.example.com/v1'), null);
  assert.equal(await getProviderApiKey('groq'), null);
  assert.ok([...secureValues.values()].every((value) => !value.includes('new-proxy-key')));
  await deleteProviderApiKey('groq');
});

test('legacy raw keys and markers migrate atomically and stale markers cannot override a new credential', async () => {
  const { saveProviderApiKey, getProviderApiKey, deleteProviderApiKey } = await providerSettingsPromise;
  secureStoreAvailable = true;
  secureValues.clear();
  secureValues.set('badboy-ai-provider-key-v1-groq', 'legacy-proxy-key');
  secureValues.set('badboy-ai-provider-base-v1-groq', 'https://old-proxy.example.com/v1');

  assert.equal(await getProviderApiKey('groq'), null);
  assert.equal(await getProviderApiKey('groq', 'https://old-proxy.example.com/v1'), 'legacy-proxy-key');
  assert.equal(await getProviderApiKey('groq', 'https://new-proxy.example.com/v1'), null);

  // Fail the best-effort legacy marker cleanup: the single record already
  // carries the new endpoint, so the leftover marker is ignored.
  failNextSecureDelete = 'marker cleanup failed';
  await saveProviderApiKey('groq', 'new-proxy-key', 'https://new-proxy.example.com/v1');
  assert.equal(secureValues.has('badboy-ai-provider-base-v1-groq'), true);
  assert.equal(await getProviderApiKey('groq', 'https://old-proxy.example.com/v1'), 'legacy-proxy-key');
  assert.equal(await getProviderApiKey('groq', 'https://new-proxy.example.com/v1'), 'new-proxy-key');
  assert.equal(await getProviderApiKey('groq', 'https://other-proxy.example.com/v1'), null);
  assert.equal(await getProviderApiKey('groq'), null);

  // A later delete removes the record and then clears the stale marker
  // without letting marker cleanup failures break deletion.
  await deleteProviderApiKey('groq');
  assert.equal(await getProviderApiKey('groq', 'https://new-proxy.example.com/v1'), null);
  assert.equal(secureValues.has('badboy-ai-provider-base-v1-groq'), false);
});

test('saving a key for a new endpoint keeps the active endpoint key available', async () => {
  const {
    saveProviderApiKey,
    getProviderApiKey,
    hasStoredProviderApiKey,
    deleteProviderApiKey,
  } = await providerSettingsPromise;
  secureStoreAvailable = true;
  secureValues.clear();

  await saveProviderApiKey('custom', 'proxy-one-key', 'https://proxy-one.example.com/v1');
  await saveProviderApiKey('custom', 'proxy-two-key', 'https://proxy-two.example.com/v1');
  assert.equal(await getProviderApiKey('custom', 'https://proxy-one.example.com/v1'), 'proxy-one-key');
  assert.equal(await getProviderApiKey('custom', 'https://proxy-two.example.com/v1'), 'proxy-two-key');
  assert.equal(await getProviderApiKey('custom'), null);
  assert.equal(await hasStoredProviderApiKey('custom'), true);

  // Rotating one endpoint only replaces that endpoint's key.
  await saveProviderApiKey('custom', 'proxy-two-rotated', 'https://proxy-two.example.com/v1');
  assert.equal(await getProviderApiKey('custom', 'https://proxy-one.example.com/v1'), 'proxy-one-key');
  assert.equal(await getProviderApiKey('custom', 'https://proxy-two.example.com/v1'), 'proxy-two-rotated');

  await deleteProviderApiKey('custom');
  assert.equal(await getProviderApiKey('custom', 'https://proxy-one.example.com/v1'), null);
  assert.equal(await getProviderApiKey('custom', 'https://proxy-two.example.com/v1'), null);
});

test('endpoint-scoped deletion removes only the selected endpoint key', async () => {
  const {
    saveProviderApiKey,
    getProviderApiKey,
    hasStoredProviderApiKey,
    deleteProviderApiKey,
  } = await providerSettingsPromise;
  secureStoreAvailable = true;
  secureValues.clear();

  await saveProviderApiKey('custom', 'key-a', 'https://proxy-a.example.com/v1');
  await saveProviderApiKey('custom', 'key-b', 'https://proxy-b.example.com/v1');
  await assert.rejects(
    () => deleteProviderApiKey('custom', 'http://insecure.example.com/v1'),
    /HTTPS/,
  );
  assert.equal(await getProviderApiKey('custom', 'https://proxy-a.example.com/v1'), 'key-a');
  assert.equal(await getProviderApiKey('custom', 'https://proxy-b.example.com/v1'), 'key-b');

  await deleteProviderApiKey('custom', 'https://proxy-a.example.com/v1');
  assert.equal(await getProviderApiKey('custom', 'https://proxy-a.example.com/v1'), null);
  assert.equal(await getProviderApiKey('custom', 'https://proxy-b.example.com/v1'), 'key-b');
  assert.equal(await hasStoredProviderApiKey('custom'), true);

  await deleteProviderApiKey('custom', 'https://proxy-b.example.com/v1');
  assert.equal(await getProviderApiKey('custom', 'https://proxy-b.example.com/v1'), null);
  assert.equal(await hasStoredProviderApiKey('custom'), false);

  // Legacy raw key + marker is endpoint-scoped too.
  secureValues.set('badboy-ai-provider-key-v1-custom', 'legacy-proxy-key');
  secureValues.set('badboy-ai-provider-base-v1-custom', 'https://old-proxy.example.com/v1');
  await deleteProviderApiKey('custom', 'https://other-proxy.example.com/v1');
  assert.equal(await getProviderApiKey('custom', 'https://old-proxy.example.com/v1'), 'legacy-proxy-key');
  await deleteProviderApiKey('custom', 'https://old-proxy.example.com/v1');
  assert.equal(await getProviderApiKey('custom', 'https://old-proxy.example.com/v1'), null);
  assert.equal(secureValues.has('badboy-ai-provider-base-v1-custom'), false);
});

test('serializes endpoint deletion with remove-all so removed keys cannot be restored', async () => {
  const {
    saveProviderApiKey,
    getProviderApiKey,
    hasStoredProviderApiKey,
    deleteProviderApiKey,
  } = await providerSettingsPromise;
  secureStoreAvailable = true;
  secureValues.clear();

  await saveProviderApiKey('custom', 'key-a', 'https://proxy-a.example.com/v1');
  await saveProviderApiKey('custom', 'key-b', 'https://proxy-b.example.com/v1');

  let releaseRead: () => void = () => {};
  let markReadStarted: () => void = () => {};
  const readStarted = new Promise<void>((resolve) => {
    markReadStarted = resolve;
  });
  const readGate = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  pauseSecureReadAfterSnapshot = async (key) => {
    if (key !== 'badboy-ai-provider-key-v1-custom') return;
    markReadStarted();
    await readGate;
  };

  const endpointDeletion = deleteProviderApiKey('custom', 'https://proxy-a.example.com/v1');
  await readStarted;
  const removeAll = deleteProviderApiKey('custom');
  // Without a per-provider queue, remove-all overtakes the paused read and
  // the endpoint deletion later writes the remaining key back.
  await new Promise((resolve) => setTimeout(resolve, 0));
  releaseRead();
  await Promise.all([endpointDeletion, removeAll]);

  assert.equal(await getProviderApiKey('custom', 'https://proxy-a.example.com/v1'), null);
  assert.equal(await getProviderApiKey('custom', 'https://proxy-b.example.com/v1'), null);
  assert.equal(await hasStoredProviderApiKey('custom'), false);
  assert.equal(secureValues.size, 0);
});

test('rejects a ninth endpoint key without touching existing credentials', async () => {
  const {
    saveProviderApiKey,
    getProviderApiKey,
    deleteProviderApiKey,
  } = await providerSettingsPromise;
  secureStoreAvailable = true;
  secureValues.clear();
  const urls = Array.from({ length: 8 }, (_, index) => `https://proxy-${index + 1}.example.com/v1`);
  for (let index = 0; index < urls.length; index += 1) {
    await saveProviderApiKey('custom', `key-${index + 1}`, urls[index]);
  }

  // Updating an already stored endpoint still works at the limit.
  await saveProviderApiKey('custom', 'key-1-rotated', urls[0]);
  assert.equal(await getProviderApiKey('custom', urls[0]), 'key-1-rotated');

  // A new endpoint is rejected and the previous record stays intact.
  await assert.rejects(
    () => saveProviderApiKey('custom', 'key-9', 'https://proxy-9.example.com/v1'),
    /Provider/,
  );
  assert.equal(await getProviderApiKey('custom', 'https://proxy-9.example.com/v1'), null);
  for (let index = 0; index < urls.length; index += 1) {
    assert.equal(
      await getProviderApiKey('custom', urls[index]),
      index === 0 ? 'key-1-rotated' : `key-${index + 1}`,
    );
  }

  // Deleting an endpoint frees a slot for a new endpoint.
  await deleteProviderApiKey('custom', urls[0]);
  await saveProviderApiKey('custom', 'key-9', 'https://proxy-9.example.com/v1');
  assert.equal(await getProviderApiKey('custom', 'https://proxy-9.example.com/v1'), 'key-9');
  for (let index = 1; index < urls.length; index += 1) {
    assert.equal(await getProviderApiKey('custom', urls[index]), `key-${index + 1}`);
  }
});

test('single-record v2 credentials stay readable and are preserved when another endpoint is saved', async () => {
  const {
    saveProviderApiKey,
    getProviderApiKey,
    hasStoredProviderApiKey,
    deleteProviderApiKey,
  } = await providerSettingsPromise;
  secureStoreAvailable = true;
  secureValues.clear();
  secureValues.set(
    'badboy-ai-provider-key-v1-custom',
    'bbcred:v2:' + JSON.stringify({
      apiKey: 'recorded-proxy-key',
      baseUrl: 'https://proxy-one.example.com/v1',
    }),
  );
  assert.equal(await getProviderApiKey('custom', 'https://proxy-one.example.com/v1'), 'recorded-proxy-key');
  assert.equal(await getProviderApiKey('custom', 'https://proxy-two.example.com/v1'), null);

  await saveProviderApiKey('custom', 'proxy-two-key', 'https://proxy-two.example.com/v1');
  assert.equal(await getProviderApiKey('custom', 'https://proxy-one.example.com/v1'), 'recorded-proxy-key');
  assert.equal(await getProviderApiKey('custom', 'https://proxy-two.example.com/v1'), 'proxy-two-key');
  assert.equal(await hasStoredProviderApiKey('custom'), true);
  await deleteProviderApiKey('custom');
});

test('provider key presence check reports stored credentials independent of endpoint matching', async () => {
  const {
    saveProviderApiKey,
    getProviderApiKey,
    hasStoredProviderApiKey,
    deleteProviderApiKey,
  } = await providerSettingsPromise;
  secureStoreAvailable = true;
  secureValues.clear();
  assert.equal(await hasStoredProviderApiKey('custom'), false);

  secureValues.set('badboy-ai-provider-key-v1-custom', 'legacy-unbound-key');
  assert.equal(await getProviderApiKey('custom', 'https://proxy.example.com/v1'), null);
  assert.equal(await hasStoredProviderApiKey('custom'), true);

  await saveProviderApiKey('custom', 'bound-key', 'https://proxy.example.com/v1');
  assert.equal(await hasStoredProviderApiKey('custom'), true);
  await deleteProviderApiKey('custom');
  assert.equal(await hasStoredProviderApiKey('custom'), false);

  secureStoreAvailable = false;
  assert.equal(await hasStoredProviderApiKey('custom'), false);
  secureStoreAvailable = true;
});

test('malformed credential records and legacy markers fail closed', async () => {
  const { getProviderApiKey } = await providerSettingsPromise;
  secureStoreAvailable = true;
  secureValues.clear();
  secureValues.set('badboy-ai-provider-key-v1-groq', 'bbcred:v2:{not-json');
  assert.equal(await getProviderApiKey('groq', 'https://api.groq.com/openai/v1'), null);
  assert.equal(await getProviderApiKey('groq'), null);

  secureValues.set('badboy-ai-provider-key-v1-groq', 'bbcred:v2:{"apiKey":"record-key","baseUrl":"http://insecure.example.com"}');
  assert.equal(await getProviderApiKey('groq', 'https://api.groq.com/openai/v1'), null);
  secureValues.set('badboy-ai-provider-key-v1-groq', 'bbcred:v3:{"credentials":[]}');
  assert.equal(await getProviderApiKey('groq', 'https://api.groq.com/openai/v1'), null);
  secureValues.set('badboy-ai-provider-key-v1-groq', 'bbcred:v3:{"credentials":[{"apiKey":"record-key","baseUrl":"http://insecure.example.com"}]}');
  assert.equal(await getProviderApiKey('groq', 'https://api.groq.com/openai/v1'), null);

  secureValues.set('badboy-ai-provider-key-v1-groq', 'legacy-key');
  secureValues.set('badboy-ai-provider-base-v1-groq', 'not a url');
  assert.equal(await getProviderApiKey('groq', 'https://api.groq.com/openai/v1'), null);
  assert.equal(await getProviderApiKey('groq'), null);

  secureValues.delete('badboy-ai-provider-base-v1-groq');
  secureValues.set('badboy-ai-provider-key-v1-groq', '   ');
  assert.equal(await getProviderApiKey('groq', 'https://api.groq.com/openai/v1'), null);
  secureValues.set('badboy-ai-provider-key-v1-groq', 'legacy\ninjected-key');
  assert.equal(await getProviderApiKey('groq', 'https://api.groq.com/openai/v1'), null);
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
