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

export type AIProviderId = 'server' | 'openrouter' | 'gemini' | 'groq' | 'together' | 'cerebras' | 'sambanova' | 'mistral' | 'cloudflare' | 'cohere' | 'nvidia' | 'custom';
export interface AIProviderPreset { id: Exclude<AIProviderId, 'server'>; label: string; baseUrl: string; }
export const AI_PROVIDER_PRESETS: AIProviderPreset[] = [
  { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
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
export const saveProviderApiKey = (providerId: AIProviderId, apiKey: string) => providerKeyStore.save(providerId, apiKey);
export const getProviderApiKey = (providerId: AIProviderId) => providerKeyStore.get(providerId);
export const deleteProviderApiKey = (providerId: AIProviderId) => providerKeyStore.delete(providerId);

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
