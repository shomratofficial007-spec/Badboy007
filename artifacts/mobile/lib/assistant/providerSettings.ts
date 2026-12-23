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

const PROVIDER_CREDENTIAL_RECORD_PREFIX = 'bbcred:v2:';
const PROVIDER_LEGACY_BASE_KEY_PREFIX = 'badboy-ai-provider-base-v1-';
const providerLegacyBaseKey = (providerId: AIProviderId) => PROVIDER_LEGACY_BASE_KEY_PREFIX + providerId;

interface StoredProviderCredential {
  apiKey: string;
  baseUrl: string | null;
}

function serializeProviderCredential(apiKey: string, baseUrl: string | null): string {
  return PROVIDER_CREDENTIAL_RECORD_PREFIX + JSON.stringify({ apiKey, baseUrl });
}

function parseStoredProviderCredential(value: string): StoredProviderCredential | null {
  if (!value.startsWith(PROVIDER_CREDENTIAL_RECORD_PREFIX)) return null;
  try {
    const parsed = JSON.parse(value.slice(PROVIDER_CREDENTIAL_RECORD_PREFIX.length)) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const candidate = parsed as { apiKey?: unknown; baseUrl?: unknown };
    if (typeof candidate.apiKey !== 'string' || !candidate.apiKey.trim()) return null;
    if (candidate.baseUrl !== null && typeof candidate.baseUrl !== 'string') return null;
    return {
      apiKey: normalizeProviderApiKey(candidate.apiKey),
      baseUrl: candidate.baseUrl === null ? null : normalizeProviderBaseUrl(candidate.baseUrl),
    };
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
  // Credentials saved before endpoint binding carried no origin marker. Treat
  // them as belonging only to the provider's official preset endpoint, never
  // to a custom proxy URL (or an unknown endpoint for custom/Cloudflare).
  return officialProviderBaseUrl(providerId) === normalizedExpectedBaseUrl ? credential.apiKey : null;
}

/**
 * Save a provider key and, when given, the exact HTTPS endpoint the key was
 * entered for. Key and endpoint are stored in one SecureStore record so a
 * failed write can never pair a new key with an old proxy marker. Callers
 * that send the key to a known upstream host pass that host back to
 * getProviderApiKey so a key saved for one endpoint is never forwarded to a
 * different origin.
 */
export async function saveProviderApiKey(
  providerId: AIProviderId,
  apiKey: string,
  baseUrl?: string,
): Promise<void> {
  let normalizedBaseUrl: string | null = null;
  if (baseUrl?.trim()) {
    normalizedBaseUrl = normalizeProviderBaseUrl(baseUrl);
  }
  const cleanApiKey = normalizeProviderApiKey(apiKey);
  if (!(await SecureStore.isAvailableAsync())) {
    throw new Error('এই ডিভাইসে Secure Storage পাওয়া যাচ্ছে না; API Key সংরক্ষণ করা হয়নি।');
  }
  // Single atomic record write: if this fails, the previous key+endpoint pair
  // (or legacy key and marker) stays untouched and internally consistent.
  await SecureStore.setItemAsync(
    providerApiKeyStorageName(providerId),
    serializeProviderCredential(cleanApiKey, normalizedBaseUrl),
  );
  try {
    await SecureStore.deleteItemAsync(providerLegacyBaseKey(providerId));
  } catch {
    /* record carries its own endpoint; a stale legacy marker is ignored */
  }
}

export async function getProviderApiKey(
  providerId: AIProviderId,
  expectedBaseUrl?: string,
): Promise<string | null> {
  try {
    if (!(await SecureStore.isAvailableAsync())) return null;
    const stored = await SecureStore.getItemAsync(providerApiKeyStorageName(providerId));
    if (!stored) return null;
    let credential: StoredProviderCredential;
    if (stored.startsWith(PROVIDER_CREDENTIAL_RECORD_PREFIX)) {
      const parsedRecord = parseStoredProviderCredential(stored);
      if (!parsedRecord) return null;
      credential = parsedRecord;
    } else {
      // Legacy raw-key layout: the key and the optional endpoint marker were
      // written as separate SecureStore items. Keep reading it so upgrades do
      // not lose saved keys, and fail closed if the marker cannot be read.
      const marker = await SecureStore.getItemAsync(providerLegacyBaseKey(providerId));
      let boundBaseUrl: string | null = null;
      if (marker?.trim()) {
        try {
          boundBaseUrl = normalizeProviderBaseUrl(marker);
        } catch {
          return null;
        }
      }
      credential = { apiKey: normalizeProviderApiKey(stored), baseUrl: boundBaseUrl };
    }
    return credentialMatchesEndpoint(providerId, credential, expectedBaseUrl);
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

export async function deleteProviderApiKey(providerId: AIProviderId): Promise<void> {
  if (!(await SecureStore.isAvailableAsync())) {
    throw new Error('এই ডিভাইসে Secure Storage পাওয়া যাচ্ছে না।');
  }
  await SecureStore.deleteItemAsync(providerApiKeyStorageName(providerId));
  try {
    await SecureStore.deleteItemAsync(providerLegacyBaseKey(providerId));
  } catch {
    /* key removal already succeeded */
  }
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
