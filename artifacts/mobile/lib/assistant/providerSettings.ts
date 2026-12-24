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

export type AIProviderId = 'server' | 'gemini' | 'groq' | 'together' | 'cerebras' | 'sambanova' | 'mistral' | 'cloudflare' | 'cohere' | 'nvidia' | 'custom';
export interface AIProviderPreset { id: Exclude<AIProviderId, 'server'>; label: string; baseUrl: string; }
export const AI_PROVIDER_PRESETS: AIProviderPreset[] = [
  { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  { id: 'gemini', label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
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
const providerLegacyBaseKey = (providerId: AIProviderId) => PROVIDER_LEGACY_BASE_KEY_PREFIX + providerId;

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
      baseUrl: candidate.baseUrl === null ? null : normalizeProviderBaseUrl(candidate.baseUrl),
    };
  } catch {
    return null;
  }
}

function serializeProviderCredentials(credentials: StoredProviderCredential[]): string {
  return PROVIDER_CREDENTIAL_RECORD_PREFIX + JSON.stringify({ credentials });
}

// Every read-modify-write of a provider's credential record must run as one
// step. Concurrent endpoint deletion, Remove all, and key saves otherwise
// race between reading the old record and writing it back, which can restore
// keys the user already removed.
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
      const parsed = JSON.parse(value.slice(PROVIDER_LEGACY_CREDENTIAL_RECORD_PREFIX.length)) as unknown;
      const credential = parseCredentialEntry(parsed);
      return credential ? [credential] : null;
    } catch {
      return null;
    }
  }
  if (!value.startsWith(PROVIDER_CREDENTIAL_RECORD_PREFIX)) return null;
  try {
    const parsed = JSON.parse(value.slice(PROVIDER_CREDENTIAL_RECORD_PREFIX.length)) as unknown;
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
  // Credentials saved before endpoint binding carried no origin marker.
  // Preset providers: only the official base URL may use an unbound key.
  if (official !== null) {
    return official === normalizedExpectedBaseUrl ? credential.apiKey : null;
  }
  // custom / cloudflare have no official preset URL. An unbound legacy key
  // would otherwise never match any endpoint after upgrade, bricking chat
  // until the user re-saves the key. Allow the currently selected endpoint
  // (expectedBaseUrl from settings) so the key stays usable; the next
  // saveProviderApiKey call re-binds it to that exact origin.
  return credential.apiKey;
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

async function readStoredCredentials(providerId: AIProviderId): Promise<StoredProviderCredential[] | null> {
  const stored = await SecureStore.getItemAsync(providerApiKeyStorageName(providerId));
  if (!stored) return null;
  if (stored.startsWith(PROVIDER_CREDENTIAL_RECORD_MARKER)) {
    return parseStoredCredentialRecord(stored);
  }
  // Legacy raw-key layout: the key and the optional endpoint marker were
  // written as separate SecureStore items. Keep reading it so upgrades do
  // not lose saved keys, and fail closed if the marker cannot be read.
  const legacy = await readLegacyCredential(providerId, stored);
  return legacy ? [legacy] : null;
}

/**
 * Save a provider key and, when given, the exact HTTPS endpoint the key was
 * entered for. Credentials for other endpoints of the same provider are kept
 * in the same SecureStore record so saving a new proxy URL never removes the
 * key the active chat route still uses. The whole record is written in one
 * operation, so a failed write can never pair a new key with an old proxy
 * marker. Callers that send the key to a known upstream host pass that host
 * back to getProviderApiKey so a key saved for one endpoint is never
 * forwarded to a different origin.
 */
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
      throw new Error('এই ডিভাইসে Secure Storage পাওয়া যাচ্ছে না; API Key সংরক্ষণ করা হয়নি।');
    }
    const existing = (await readStoredCredentials(providerId)) ?? [];
    const officialBaseUrl = normalizedBaseUrl ? officialProviderBaseUrl(providerId) : null;
    const retained = existing.filter((credential) => {
      if (credential.baseUrl === normalizedBaseUrl) return false;
      if (normalizedBaseUrl && officialBaseUrl === normalizedBaseUrl && credential.baseUrl === null) {
        return false;
      }
      return true;
    });
    if (retained.length >= MAX_STORED_PROVIDER_CREDENTIALS) {
      throw new Error(
        `এই Provider-এ সর্বোচ্চ ${MAX_STORED_PROVIDER_CREDENTIALS}টি আলাদা এন্ডপয়েন্টের API Key রাখা যায়। নতুন Key সেভ হয়নি; আগের Key অক্ষত আছে।`,
      );
    }
    retained.push({ apiKey: cleanApiKey, baseUrl: normalizedBaseUrl });
    const credentials = retained;
    // Single atomic record write: if this fails, the previous credentials (or
    // legacy key and marker) stay untouched and internally consistent.
    await SecureStore.setItemAsync(
      providerApiKeyStorageName(providerId),
      serializeProviderCredentials(credentials),
    );
    try {
      await SecureStore.deleteItemAsync(providerLegacyBaseKey(providerId));
    } catch {
      /* record carries its own endpoints; a stale legacy marker is ignored */
    }
  });
}

export async function getProviderApiKey(
  providerId: AIProviderId,
  expectedBaseUrl?: string,
): Promise<string | null> {
  try {
    if (!(await SecureStore.isAvailableAsync())) return null;
    const credentials = await readStoredCredentials(providerId);
    if (!credentials) return null;
    for (let index = credentials.length - 1; index >= 0; index -= 1) {
      const apiKey = credentialMatchesEndpoint(providerId, credentials[index], expectedBaseUrl);
      if (apiKey) return apiKey;
    }
    return null;
  } catch {
    return null;
  }
}

/** True when any credential is stored for the provider, even if it belongs to a different endpoint. */
export async function hasStoredProviderApiKey(providerId: AIProviderId): Promise<boolean> {
  try {
    if (!(await SecureStore.isAvailableAsync())) return false;
    const stored = await SecureStore.getItemAsync(providerApiKeyStorageName(providerId));
    return Boolean(stored && stored.trim());
  } catch {
    return false;
  }
}

/**
 * Delete stored credentials for a provider. When baseUrl is given, only the
 * key bound to that exact HTTPS endpoint is removed and other endpoint keys
 * are preserved; without baseUrl the whole provider record is removed.
 */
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

/** Local router credentials stay in device SecureStore and never pass through the Worker. */
export async function saveLocalOmniRouteApiKey(apiKey: string): Promise<void> {
  const clean = apiKey.trim();
  if (!clean || clean.length > 4096 || /[\r\n]/.test(clean)) {
    throw new Error('Local OmniRoute API Key-এর ফরম্যাট সঠিক নয়।');
  }
  if (!(await SecureStore.isAvailableAsync())) {
    throw new Error('এই ডিভাইসে Secure Storage পাওয়া যাচ্ছে না; Local OmniRoute Key সংরক্ষণ করা হয়নি।');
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

/**
 * Fetch provider models via the authenticated Worker. Provider keys are sent
 * only for the request and are not stored by the Worker.
 */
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
  const payload = await response.json().catch(() => ({})) as {
    data?: unknown;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(payload.error ?? 'Provider model list failed (HTTP ' + response.status + ').');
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
