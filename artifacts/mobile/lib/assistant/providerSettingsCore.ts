export function normalizeProviderBaseUrl(value: string): string {
  const input = value.trim();
  if (!input) throw new Error('Provider API Base URL দিন।');
  let parsed: URL;
  try { parsed = new URL(input); } catch { throw new Error('সঠিক absolute HTTPS URL দিন।'); }
  if (parsed.protocol !== 'https:') throw new Error('নিরাপত্তার জন্য HTTPS endpoint ব্যবহার করুন।');
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('Base URL-এ username, password, query বা fragment রাখা যাবে না।');
  if (parsed.port) throw new Error('Cloudflare Worker provider endpoints must use HTTPS port 443.');
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const blockedHost = !hostname.includes('.') ||
    hostname.includes(':') ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) ||
    ['localhost', '.localhost', '.local', '.internal', '.test', '.invalid', '.example', '.onion']
      .some((suffix) => hostname === suffix || hostname.endsWith(suffix));
  if (blockedHost) throw new Error('Cloudflare Worker থেকে public HTTPS hostname ব্যবহার করুন; localhost ও IP endpoint সমর্থিত নয়।');
  return parsed.toString().replace(/\/+$/, '');
}

export type ModelCapability = 'text' | 'vision' | 'tool';

export interface ProviderModelEntry {
  id: string;
  capabilities: ModelCapability[];
}

export const PROVIDER_MODEL_ID_PATTERN = /^[\w./:@-]{1,200}$/;
const RETIRED_MODEL_PATTERN = new RegExp(['g', 'pt'].join(''), 'i');

/** Retired-model policy applied to catalogs, manual IDs and saved settings. */
export function isBannedProviderModelId(value: unknown): boolean {
  return typeof value === 'string' && RETIRED_MODEL_PATTERN.test(value);
}

export function isValidProviderModelId(value: unknown): value is string {
  return typeof value === 'string' &&
    PROVIDER_MODEL_ID_PATTERN.test(value) &&
    !isBannedProviderModelId(value);
}

export function parseProviderModels(payload: unknown): ProviderModelEntry[] {
  if (typeof payload !== 'object' || payload === null || !('data' in payload) || !Array.isArray((payload as { data?: unknown }).data)) {
    throw new Error('Provider Groq-compatible /models response দেয়নি।');
  }
  const data = (payload as { data: Array<{ id?: unknown; capabilities?: unknown }> }).data;
  const byId = new Map<string, ProviderModelEntry>();
  for (const item of data) {
    const id = item?.id;
    if (!isValidProviderModelId(id) || byId.has(id)) continue;
    const rawCaps = Array.isArray(item.capabilities) ? item.capabilities : [];
    const caps = (['text', 'vision', 'tool'] as const).filter((cap) => rawCaps.includes(cap));
    byId.set(id, { id, capabilities: caps.length > 0 ? caps : ['text'] });
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)).slice(0, 500);
}

export function parseProviderModelIds(payload: unknown): string[] {
  return parseProviderModels(payload).map((item) => item.id);
}

export interface SecureKeyStorageAdapter {
  isAvailableAsync(): Promise<boolean>;
  setItemAsync(key: string, value: string): Promise<void>;
  getItemAsync(key: string): Promise<string | null>;
  deleteItemAsync(key: string): Promise<void>;
}

export function normalizeProviderApiKey(apiKey: string): string {
  const clean = apiKey.trim();
  if (!clean) throw new Error('API Key ফাঁকা রাখা যাবে না।');
  if (clean.length > 4096 || /[\r\n]/.test(clean)) throw new Error('API Key-এর ফরম্যাট সঠিক নয়।');
  return clean;
}

export function providerApiKeyStorageName(providerId: string): string {
  return `badboy-ai-provider-key-v1-${providerId}`;
}

export function createProviderKeyStore(adapter: SecureKeyStorageAdapter) {
  const keyFor = providerApiKeyStorageName;
  return {
    async save(providerId: string, apiKey: string): Promise<void> {
      const clean = normalizeProviderApiKey(apiKey);
      if (!(await adapter.isAvailableAsync())) throw new Error('এই ডিভাইসে Secure Storage পাওয়া যাচ্ছে না; API Key সংরক্ষণ করা হয়নি।');
      await adapter.setItemAsync(keyFor(providerId), clean);
    },
    async get(providerId: string): Promise<string | null> {
      if (!(await adapter.isAvailableAsync())) return null;
      return adapter.getItemAsync(keyFor(providerId));
    },
    async delete(providerId: string): Promise<void> {
      if (!(await adapter.isAvailableAsync())) throw new Error('এই ডিভাইসে Secure Storage পাওয়া যাচ্ছে না।');
      await adapter.deleteItemAsync(keyFor(providerId));
    },
  };
}
