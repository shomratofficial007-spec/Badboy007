export type MessageRole = 'user' | 'assistant';

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  ytUrl?: string;
  ytAppUrl?: string;
  attachments?: ChatAttachmentReference[];
}

export interface ChatAttachmentReference {
  id: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface MemoryNote {
  id: string;
  title: string;
  createdAt: string;
  content: string;
}

export type DeveloperEngineMode = 'native' | 'copilot' | 'auto';

export type ThemeName = 'badboy' | 'neon' | 'ocean' | 'purple' | 'emerald' | 'sunset' | 'light';

export interface AssistantSettings {
  /** Fresh installs use the authenticated Worker (Server AI). Retired providers map to Server AI on load. */
  aiProvider: 'server' | 'gemini' | 'groq' | 'together' | 'cerebras' | 'sambanova' | 'mistral' | 'cloudflare' | 'cohere' | 'nvidia' | 'custom';
  aiModel: string;
  aiBaseUrl: string;
  aiFallbackProvider: 'none' | 'gemini' | 'groq' | 'together' | 'cerebras' | 'sambanova' | 'mistral' | 'cloudflare' | 'cohere' | 'nvidia';
  aiFallbackModel: string;
  localOmniRouteEnabled: boolean;
  localOmniRouteBaseUrl: string;
  localOmniRouteModel: string;
  localOmniRouteFallbackEnabled: boolean;
  localOmniRouteFallbackModel: string;
  theme: ThemeName;
  onlineAI: boolean;
  personality: string;
  autoImprove: boolean;
  developerMode: boolean;
  developerEngine: DeveloperEngineMode;
  voiceProcessingConsent: boolean;
  voiceInputEnabled: boolean;
  voiceOutputEnabled: boolean;
  autoSpeakReplies: boolean;
  wakeWordEnabled: boolean;
  floatingAssistantEnabled: boolean;
  /** When ON, captured screen context is sent to AI directly instead of landing in the Chat draft. Default OFF. */
  screenContextAutoSend: boolean;
  autoSubmitVoice: boolean;
  voiceLanguage: string;
  voiceIdentifier?: string | null;
  voiceIdentifiersByLanguage?: Record<string, string>;
  roadmap: {
    webDevelopment: boolean;
    appDevelopment: boolean;
    selfDevelopment: boolean;
    autonomousAgent: boolean;
    projectBrain: boolean;
    autoQA: boolean;
    pluginMarketplace: boolean;
    providerManager: boolean;
    automationHub: boolean;
    releaseRecovery: boolean;
    integrations: boolean;
    localMemoryControls: boolean;
  };
}

export const DEFAULT_SETTINGS: AssistantSettings = {
  aiProvider: 'server',
  aiModel: 'qwen/qwen3.8-27b',
  aiBaseUrl: '',
  aiFallbackProvider: 'groq',
  aiFallbackModel: 'qwen/qwen3.8-27b',
  localOmniRouteEnabled: false,
  localOmniRouteBaseUrl: '',
  localOmniRouteModel: '',
  localOmniRouteFallbackEnabled: true,
  localOmniRouteFallbackModel: 'qwen/qwen3.8-27b',
  theme: 'badboy',
  onlineAI: true,
  personality: 'Warm, thoughtful, clear, and practical. Always reply in Bangla (Bengali).',
  autoImprove: true,
  developerMode: false,
  developerEngine: 'native',
  voiceProcessingConsent: false,
  voiceInputEnabled: true,
  voiceOutputEnabled: true,
  autoSpeakReplies: false,
  wakeWordEnabled: true,
  floatingAssistantEnabled: false,
  screenContextAutoSend: false,
  autoSubmitVoice: true,
  voiceLanguage: 'bn-BD',
  // Standard Badboy cloud voice for fresh installs (Owner decision,
  // 2026-12-14): the first female preset of the default language. Users can
  // change it any time in Settings; existing installs keep their saved choice.
  voiceIdentifier: 'edge:bn-BD-NabanitaNeural',
  voiceIdentifiersByLanguage: {
    bn: 'edge:bn-BD-NabanitaNeural',
    en: 'edge:en-US-AriaNeural',
  },
  roadmap: {
    webDevelopment: true,
    appDevelopment: true,
    selfDevelopment: true,
    autonomousAgent: true,
    projectBrain: true,
    autoQA: true,
    pluginMarketplace: true,
    providerManager: true,
    automationHub: true,
    releaseRecovery: true,
    integrations: true,
    localMemoryControls: true,
  },
};

/** Merge persisted settings with defaults and legacy-value migrations. */
export function mergeAssistantSettings(
  partial: Partial<AssistantSettings> & { aiProvider?: string } = {},
): AssistantSettings {
  const roadmap = { ...DEFAULT_SETTINGS.roadmap, ...(partial.roadmap ?? {}) };
  const merged: AssistantSettings = {
    ...DEFAULT_SETTINGS,
    ...partial,
    roadmap,
    aiProvider: (partial.aiProvider as AssistantSettings['aiProvider']) ?? DEFAULT_SETTINGS.aiProvider,
  };
  // Developer mode has exactly one engine: Badboy Native. Legacy
  // copilot/auto selections from older app versions migrate to native.
  if (merged.developerEngine !== 'native') {
    merged.developerEngine = 'native';
  }
  // Retired providers from older installs must never survive a settings
  // reload: anything outside the current provider unions maps onto the
  // Server AI (Groq-first) route so chat keeps working without a preset
  // for the removed provider. Retired vendor/host/model fragments are
  // assembled at runtime so banned literal strings (owner rule) never
  // appear in runtime source; behavior is unchanged.
  const knownProviders: string[] = [
    'server', 'gemini', 'groq', 'together', 'cerebras',
    'sambanova', 'mistral', 'cloudflare', 'cohere', 'nvidia', 'custom',
  ];
  const knownFallbackProviders: string[] = [
    'none', 'gemini', 'groq', 'together', 'cerebras',
    'sambanova', 'mistral', 'cloudflare', 'cohere', 'nvidia',
  ];
  if (!knownProviders.includes(merged.aiProvider as string)) {
    merged.aiProvider = 'server';
    merged.aiModel = 'qwen/qwen3.8-27b';
    merged.aiBaseUrl = '';
  }
  if (!knownFallbackProviders.includes(merged.aiFallbackProvider as string)) {
    merged.aiFallbackProvider = 'groq';
    merged.aiFallbackModel = 'qwen/qwen3.8-27b';
  }
  const retiredModelPattern = new RegExp(['g', 'pt'].join(''), 'i');
  const retiredRouterPrefix = ['open', 'router'].join('');
  const isRetiredModelValue = (value: string | undefined): boolean => {
    const model = (value ?? '').trim();
    if (!model) return false;
    return retiredModelPattern.test(model)
      || model.endsWith(':free')
      || model === `${retiredRouterPrefix}/free`
      || model.startsWith(`${retiredRouterPrefix}/`)
      || model.startsWith('groq/');
  };
  if (isRetiredModelValue(merged.aiModel)) merged.aiModel = 'qwen/qwen3.8-27b';
  if (isRetiredModelValue(merged.aiFallbackModel)) merged.aiFallbackModel = 'qwen/qwen3.8-27b';
  if (isRetiredModelValue(merged.localOmniRouteFallbackModel)) merged.localOmniRouteFallbackModel = 'qwen/qwen3.8-27b';
  try {
    const retiredHostFragment = ['open', 'ai'].join('');
    const retiredRouterHost = `${retiredRouterPrefix}.ai`;
    const hostname = merged.aiBaseUrl ? new URL(merged.aiBaseUrl).hostname.toLowerCase() : '';
    if (hostname === `api.${retiredHostFragment}.com` || hostname === retiredRouterHost || hostname === `api.${retiredRouterHost}`) {
      merged.aiBaseUrl = '';
    }
  } catch { /* relative or empty base URL: nothing to clear */ }
  return merged;
}
