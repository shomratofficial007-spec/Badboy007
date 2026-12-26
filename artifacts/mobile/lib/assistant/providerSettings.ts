import * as SecureStore from 'expo-secure-store';
import { fetch as expoFetch } from 'expo/fetch';
import { apiUrl } from './ownerJsonRequest';
import { getOwnerToken } from './ownerAuth';
import {
  normalizeProviderApiKey,
  normalizeProviderBaseUrl,
  parseProviderModels,
  providerApiKeyStorageName,
  type ModelCapability,
  type ProviderModelEntry,
} from './providerSettingsCore';

export {
  isBannedProviderModelId,
  isValidProviderModelId,
  normalizeProviderBaseUrl,
  type ModelCapability,
  type ProviderModelEntry,
} from './providerSettingsCore';

export type AIProviderId =
  | 'server'
  | 'gemini'
  | 'groq'
  | 'together'
  | 'cerebras'
  | 'sambanova'
  | 'mistral'
  | 'cloudflare'
  | 'cohere'
  | 'nvidia'
  | 'custom';

export interface AIProviderPreset {
  id: Exclude<AIProviderId, 'server'>;
  label: string;
  baseUrl: string;
}

/** Official upstreams only. No retired consumer-facing vendors in this list. */
export const AI_PROVIDER_PRESETS: AIProviderPreset[] = [
  { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  },
  { id: 'together', label: 'Together AI', baseUrl: 'https://api.together.xyz/v1' },
  { id: 'cerebras', label: 'Cerebras', baseUrl: 'https://api.cerebras.ai/v1' },
  { id: 'sambanova', label: 'SambaNova', baseUrl: 'https://api.sambanova.ai/v1' },
  { id: 'mistral', label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1' },
  { id: 'cloudflare', label: 'Cloudflare Workers AI', baseUrl: '' },
  { id: 'cohere', label: 'Cohere', baseUrl: 'https://api.cohere.ai/compatibility/v1' },
  { id: 'nvidia', label: 'NVIDIA NIM', baseUrl: 'https://integrate.api.nvidia.com/v1' },
  { id: 'custom', label: 'Custom / Proxy', baseUrl: '' },
];

const PROVIDER_CREDENTIAL_RECORD_PREFIX = 'bbcred:v3:';
const PROVIDER_LEGACY_CREDENTIAL_RECORD_PREFIX = 'bbcred:v2:';
const PROVIDER_CREDENTIAL_RECORD_MARKER = 'bbcred:';
const MAX_STORED_PROVIDER_CREDENTIALS = 8;
const PROVIDER_LEGACY_BASE_KEY_PREFIX = 'badboy-ai-provider-base-v1-';
const providerLegacyBaseKey = (providerId: AIProviderId) =>
  PROVIDER_LEGACY_BASE_KEY_PREFIX + providerId;

interface StoredProviderCredential {
  apiKey: string;
  baseUrl: string | null;
}

function parseCredentialEntry(value: unknown): StoredProviderCredential | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as { apiKey?: unknown; baseUrl?: unknown };
  if (typeof candidate.apiKey !== 'string' || !candidate.apiKey.trim()) return null;
  if (candidate.baseUrl !== null && typeof candidate.baseUrl !== 'string') return null;
  try {
    return {
      apiKey: normalizeProviderApiKey(candidate.apiKey),
      baseUrl:
        candidate.baseUrl === null ? null : normalizeProviderBaseUrl(candidate.baseUrl),
    };
  } catch {
    return null;
  }
}

function serializeProviderCredentials(credentials: StoredProviderCredential[]): string {
  return PROVIDER_CREDENTIAL_RECORD_PREFIX + JSON.stringify({ credentials });
}

const providerCredentialOperationQueues = new Map<AIProviderId, Promise<void>>();

function enqueueProviderCredentialOperation<T>(
  providerId: AIProviderId,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = providerCredentialOperationQueues.get(providerId) ?? Promise.resolve();
  const result = previous.then(operation, operation);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );
  providerCredentialOperationQueues.set(providerId, tail);
  void tail.then(() => {
    if (providerCredentialOperationQueues.get(providerId) === tail) {
      providerCredentialOperationQueues.delete(providerId);
    }
  });
  return result;
}

function parseStoredCredentialRecord(value: string): StoredProviderCredential[] | null {
  if (value.startsWith(PROVIDER_LEGACY_CREDENTIAL_RECORD_PREFIX)) {
    try {
      const parsed = JSON.parse(
        value.slice(PROVIDER_LEGACY_CREDENTIAL_RECORD_PREFIX.length),
      ) as unknown;
      const credential = parseCredentialEntry(parsed);
      return credential ? [credential] : null;
    } catch {
      return null;
    }
  }
  if (!value.startsWith(PROVIDER_CREDENTIAL_RECORD_PREFIX)) return null;
  try {
    const parsed = JSON.parse(
      value.slice(PROVIDER_CREDENTIAL_RECORD_PREFIX.length),
    ) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const list = (parsed as { credentials?: unknown }).credentials;
    if (!Array.isArray(list) || list.length === 0) return null;
    const credentials: StoredProviderCredential[] = [];
    for (const item of list) {
      const credential = parseCredentialEntry(item);
      if (!credential) return null;
      credentials.push(credential);
    }
    return credentials;
  } catch {
    return null;
  }
}

function officialProviderBaseUrl(providerId: AIProviderId): string | null {
  const presetBaseUrl = AI_PROVIDER_PRESETS.find((item) => item.id === providerId)?.baseUrl;
  if (!presetBaseUrl) return null;
  try {
    return normalizeProviderBaseUrl(presetBaseUrl);
  } catch {
    return null;
  }
}

function credentialMatchesEndpoint(
  providerId: AIProviderId,
  credential: StoredProviderCredential,
  expectedBaseUrl?: string,
): string | null {
  const expectsEndpoint = Boolean(expectedBaseUrl?.trim());
  if (credential.baseUrl) {
    if (!expectsEndpoint) return null;
    let normalizedExpectedBaseUrl: string;
    try {
      normalizedExpectedBaseUrl = normalizeProviderBaseUrl(expectedBaseUrl as string);
    } catch {
      return null;
    }
    return credential.baseUrl === normalizedExpectedBaseUrl ? credential.apiKey : null;
  }
  if (!expectsEndpoint) return credential.apiKey;
  let normalizedExpectedBaseUrl: string;
  try {
    normalizedExpectedBaseUrl = normalizeProviderBaseUrl(expectedBaseUrl as string);
  } catch {
    return null;
  }
  const official = officialProviderBaseUrl(providerId);
  // Credentials saved before endpoint binding carried no origin marker. Treat
  // them as belonging only to the provider's official preset endpoint, never
  // to a custom proxy URL (or an unknown endpoint for custom/Cloudflare).
  return official === normalizedExpectedBaseUrl ? credential.apiKey : null;
}

async function readLegacyCredential(
  providerId: AIProviderId,
  stored: string,
): Promise<StoredProviderCredential | null> {
  const marker = await SecureStore.getItemAsync(providerLegacyBaseKey(providerId));
  let boundBaseUrl: string | null = null;
  if (marker?.trim()) {
    try {
      boundBaseUrl = normalizeProviderBaseUrl(marker);
    } catch {
      return null;
    }
  }
  try {
    return { apiKey: normalizeProviderApiKey(stored), baseUrl: boundBaseUrl };
  } catch {
    return null;
  }
}

async function readStoredCredentials(
  providerId: AIProviderId,
): Promise<StoredProviderCredential[] | null> {
  const stored = await SecureStore.getItemAsync(providerApiKeyStorageName(providerId));
  if (!stored) return null;
  if (stored.startsWith(PROVIDER_CREDENTIAL_RECORD_MARKER)) {
    return parseStoredCredentialRecord(stored);
  }
  const legacy = await readLegacyCredential(providerId, stored);
  return legacy ? [legacy] : null;
}

export async function saveProviderApiKey(
  providerId: AIProviderId,
  apiKey: string,
  baseUrl?: string,
): Promise<void> {
  return enqueueProviderCredentialOperation(providerId, async () => {
    let normalizedBaseUrl: string | null = null;
    if (baseUrl?.trim()) {
      normalizedBaseUrl = normalizeProviderBaseUrl(baseUrl);
    }
    const cleanApiKey = normalizeProviderApiKey(apiKey);
    if (!(await SecureStore.isAvailableAsync())) {
      throw new Error(
        'এই ডিভাইসে Secure Storage পাওয়া যাচ্ছে না; API Key সংরক্ষণ করা হয়নি।',
      );
    }
    const existing = (await readStoredCredentials(providerId)) ?? [];
    const official = officialProviderBaseUrl(providerId);
    const retained: StoredProviderCredential[] = [];
    for (const credential of existing) {
      if (credential.baseUrl === normalizedBaseUrl) continue; // replaced by new entry
      if (normalizedBaseUrl && credential.baseUrl === null) {
        // Binding official URL consumes unbound. Binding a *different* endpoint
        // keeps the unbound key by rebinding it to the official origin so the
        // official route does not lose its credential (Devin #255).
        if (official && normalizedBaseUrl !== official) {
          retained.push({ apiKey: credential.apiKey, baseUrl: official });
        }
        // else: consuming unbound into official (or custom with no official)
        continue;
      }
      retained.push(credential);
    }
    if (retained.length >= MAX_STORED_PROVIDER_CREDENTIALS) {
      throw new Error(
        `এই Provider-এ সর্বোচ্চ ${MAX_STORED_PROVIDER_CREDENTIALS}টি আলাদা এন্ডপয়েন্টের API Key রাখা যায়। নতুন Key সেভ হয়নি; আগের Key অক্ষত আছে।`,
      );
    }
    retained.push({ apiKey: cleanApiKey, baseUrl: normalizedBaseUrl });
    await SecureStore.setItemAsync(
      providerApiKeyStorageName(providerId),
      serializeProviderCredentials(retained),
    );
    try {
      await SecureStore.deleteItemAsync(providerLegacyBaseKey(providerId));
    } catch {
      /* stale legacy marker ignored */
    }
  });
}

/**
 * Resolve the API key for a provider+endpoint.
 *
 * SIDE EFFECT: when a legacy unbound key matches the *official* preset URL,
 * this getter binds it to that official origin (queued with save/delete).
 * Custom/Cloudflare never auto-bind (no official origin). Bind failures are
 * ignored — the resolved key is always returned.
 */
export async function getProviderApiKey(
  providerId: AIProviderId,
  expectedBaseUrl?: string,
): Promise<string | null> {
  try {
    if (!(await SecureStore.isAvailableAsync())) return null;
    // Queue serializes resolve+optional bind with save/delete so a concurrent
    // Remove-all cannot be overwritten by a late migration write (Devin #255).
    return await enqueueProviderCredentialOperation(providerId, async () => {
      const credentials = await readStoredCredentials(providerId);
      if (!credentials) return null;
      for (let index = credentials.length - 1; index >= 0; index -= 1) {
        const credential = credentials[index];
        const apiKey = credentialMatchesEndpoint(providerId, credential, expectedBaseUrl);
        if (!apiKey) continue;
        // Auto-bind only when the provider has a known official URL. Custom /
        // Cloudflare have no preset origin — binding draft URLs would pin the
        // key to an incomplete endpoint (Devin #255 incomplete-URL case).
        const official = officialProviderBaseUrl(providerId);
        if (!credential.baseUrl && expectedBaseUrl?.trim() && official) {
          let normalizedExpected: string | null = null;
          try {
            normalizedExpected = normalizeProviderBaseUrl(expectedBaseUrl);
          } catch {
            normalizedExpected = null;
          }
          // Only bind when the active endpoint is the official one; never pin
          // an unbound key to a proxy/custom draft from a partial URL edit.
          if (normalizedExpected && normalizedExpected === official) {
            const existing = credentials.filter((item) => {
              if (item.baseUrl === normalizedExpected) return false;
              if (item.baseUrl === null) return false;
              return true;
            });
            if (existing.length < MAX_STORED_PROVIDER_CREDENTIALS) {
              existing.push({ apiKey, baseUrl: normalizedExpected });
              try {
                await SecureStore.setItemAsync(
                  providerApiKeyStorageName(providerId),
                  serializeProviderCredentials(existing),
                );
              } catch {
                /* bind failed; unbound resolve still returned below */
              }
            }
          }
        }
        return apiKey;
      }
      return null;
    });
  } catch {
    return null;
  }
}

/**
 * When `expectedBaseUrl` is set, true only if a key would resolve for that
 * endpoint (same rules as getProviderApiKey). Without it, true if any
 * credential record exists for the provider (Remove-all / cleanup UI).
 */
export async function hasStoredProviderApiKey(
  providerId: AIProviderId,
  expectedBaseUrl?: string,
): Promise<boolean> {
  try {
    if (!(await SecureStore.isAvailableAsync())) return false;
    if (expectedBaseUrl?.trim()) {
      const credentials = await readStoredCredentials(providerId);
      if (!credentials) return false;
      return credentials.some((credential) =>
        Boolean(credentialMatchesEndpoint(providerId, credential, expectedBaseUrl)),
      );
    }
    const stored = await SecureStore.getItemAsync(providerApiKeyStorageName(providerId));
    return Boolean(stored && stored.trim());
  } catch {
    return false;
  }
}

export async function deleteProviderApiKey(
  providerId: AIProviderId,
  baseUrl?: string,
): Promise<void> {
  return enqueueProviderCredentialOperation(providerId, async () => {
    if (!(await SecureStore.isAvailableAsync())) {
      throw new Error('এই ডিভাইসে Secure Storage পাওয়া যাচ্ছে না।');
    }
    const storageName = providerApiKeyStorageName(providerId);
    if (!baseUrl?.trim()) {
      await SecureStore.deleteItemAsync(storageName);
      try {
        await SecureStore.deleteItemAsync(providerLegacyBaseKey(providerId));
      } catch {
        /* key removal already succeeded */
      }
      return;
    }

    const normalizedBaseUrl = normalizeProviderBaseUrl(baseUrl);
    const stored = await SecureStore.getItemAsync(storageName);
    if (!stored) return;
    if (stored.startsWith(PROVIDER_CREDENTIAL_RECORD_MARKER)) {
      const credentials = parseStoredCredentialRecord(stored);
      if (!credentials) return;
      const remaining = credentials.filter(
        (credential) => !credentialMatchesEndpoint(providerId, credential, normalizedBaseUrl),
      );
      if (remaining.length === credentials.length) return;
      if (remaining.length > 0) {
        await SecureStore.setItemAsync(storageName, serializeProviderCredentials(remaining));
        return;
      }
      await SecureStore.deleteItemAsync(storageName);
      try {
        await SecureStore.deleteItemAsync(providerLegacyBaseKey(providerId));
      } catch {
        /* endpoint key removal already succeeded */
      }
      return;
    }

    const legacy = await readLegacyCredential(providerId, stored);
    if (!legacy || !credentialMatchesEndpoint(providerId, legacy, normalizedBaseUrl)) return;
    await SecureStore.deleteItemAsync(storageName);
    try {
      await SecureStore.deleteItemAsync(providerLegacyBaseKey(providerId));
    } catch {
      /* endpoint key removal already succeeded */
    }
  });
}

const LOCAL_OMNIROUTE_KEY = 'badboy-ai-local-omniroute-key-v1';

export async function saveLocalOmniRouteApiKey(apiKey: string): Promise<void> {
  const clean = apiKey.trim();
  if (!clean || clean.length > 4096 || /[\r\n]/.test(clean)) {
    throw new Error('Local OmniRoute API Key-এর ফরম্যাট সঠিক নয়।');
  }
  if (!(await SecureStore.isAvailableAsync())) {
    throw new Error(
      'এই ডিভাইসে Secure Storage পাওয়া যাচ্ছে না; Local OmniRoute Key সংরক্ষণ করা হয়নি।',
    );
  }
  await SecureStore.setItemAsync(LOCAL_OMNIROUTE_KEY, clean);
}

export async function getLocalOmniRouteApiKey(): Promise<string | null> {
  if (!(await SecureStore.isAvailableAsync())) return null;
  return SecureStore.getItemAsync(LOCAL_OMNIROUTE_KEY);
}

export async function deleteLocalOmniRouteApiKey(): Promise<void> {
  if (!(await SecureStore.isAvailableAsync())) {
    throw new Error('এই ডিভাইসে Secure Storage পাওয়া যাচ্ছে না।');
  }
  await SecureStore.deleteItemAsync(LOCAL_OMNIROUTE_KEY);
}

export async function fetchProviderModelEntries(
  baseUrl: string,
  apiKey: string,
  providerId: Exclude<AIProviderId, 'server'>,
): Promise<ProviderModelEntry[]> {
  const normalizedBaseUrl = normalizeProviderBaseUrl(baseUrl);
  const cleanApiKey = apiKey.trim();
  if (!cleanApiKey) throw new Error('প্রথমে API Key সংরক্ষণ করুন।');

  const ownerToken = await getOwnerToken();
  if (!ownerToken) {
    throw new Error('Owner login is required. Enter your Badboy Owner Token to continue.');
  }

  const response = await expoFetch(apiUrl('/assistant/provider-models'), {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + ownerToken,
      'X-Provider-Key': cleanApiKey,
    },
    body: JSON.stringify({ providerId, baseUrl: normalizedBaseUrl }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    data?: unknown;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(
      payload.error ?? 'Provider model list failed (HTTP ' + response.status + ').',
    );
  }
  return parseProviderModels(payload);
}

export async function fetchProviderModels(
  baseUrl: string,
  apiKey: string,
  providerId: Exclude<AIProviderId, 'server'>,
): Promise<string[]> {
  const entries = await fetchProviderModelEntries(baseUrl, apiKey, providerId);
  return entries.map((entry) => entry.id);
}
