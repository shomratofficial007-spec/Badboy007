import * as SecureStore from 'expo-secure-store';
import { fetch as expoFetch } from 'expo/fetch';
import { apiUrl } from './ownerJsonRequest';
import { getOwnerToken } from './ownerAuth';
import {
  createProviderKeyStore,
  normalizeProviderBaseUrl,
  parseProviderModels,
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

const providerKeyStore = createProviderKeyStore(SecureStore);
const PROVIDER_BASE_KEY_PREFIX = 'badboy-ai-provider-base-v1-';
const providerBaseKey = (providerId: AIProviderId) => PROVIDER_BASE_KEY_PREFIX + providerId;

async function readProviderBaseUrl(providerId: AIProviderId): Promise<string | null> {
  try {
    if (!(await SecureStore.isAvailableAsync())) return null;
    return await SecureStore.getItemAsync(providerBaseKey(providerId));
  } catch {
    return null;
  }
}

/**
 * Save a provider key and, when given, the exact HTTPS endpoint the key was
 * entered for. Callers that send the key to a known upstream host can pass that
 * host back to getProviderApiKey so a key saved for a custom proxy is never
 * forwarded to a different origin.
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
  await providerKeyStore.save(providerId, apiKey);
  try {
    if (normalizedBaseUrl) {
      await SecureStore.setItemAsync(providerBaseKey(providerId), normalizedBaseUrl);
    } else {
      await SecureStore.deleteItemAsync(providerBaseKey(providerId));
    }
  } catch {
    /* key itself is saved; an unavailable base marker falls back to legacy lookup */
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

export async function getProviderApiKey(
  providerId: AIProviderId,
  expectedBaseUrl?: string,
): Promise<string | null> {
  const key = await providerKeyStore.get(providerId);
  if (!key) return null;
  const boundBaseUrl = await readProviderBaseUrl(providerId);
  if (boundBaseUrl && !expectedBaseUrl?.trim()) return null;
  if (!expectedBaseUrl?.trim()) return key;
  let normalizedExpectedBaseUrl: string;
  try {
    normalizedExpectedBaseUrl = normalizeProviderBaseUrl(expectedBaseUrl);
  } catch {
    return null;
  }
  if (boundBaseUrl) {
    return boundBaseUrl === normalizedExpectedBaseUrl ? key : null;
  }
  // Keys saved before endpoint binding carried no origin marker. Treat them
  // as belonging only to the provider's official preset endpoint, never to a
  // custom proxy URL (or an unknown endpoint for custom/Cloudflare).
  return officialProviderBaseUrl(providerId) === normalizedExpectedBaseUrl ? key : null;
}

export async function deleteProviderApiKey(providerId: AIProviderId): Promise<void> {
  await providerKeyStore.delete(providerId);
  try {
    if (await SecureStore.isAvailableAsync()) {
      await SecureStore.deleteItemAsync(providerBaseKey(providerId));
    }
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
