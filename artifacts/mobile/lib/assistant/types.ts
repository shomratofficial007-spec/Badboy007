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
  /** Fresh installs use the authenticated Worker (Server AI). The retired on-device provider maps to Server AI on load. */
  aiProvider: 'server' | 'openrouter' | 'gemini' | 'groq' | 'together' | 'cerebras' | 'sambanova' | 'mistral' | 'cloudflare' | 'cohere' | 'nvidia' | 'custom';
  aiModel: string;
  aiBaseUrl: string;
  aiFallbackProvider: 'none' | 'openrouter' | 'gemini' | 'groq' | 'together' | 'cerebras' | 'sambanova' | 'mistral' | 'cloudflare' | 'cohere' | 'nvidia';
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
  aiModel: 'openrouter/free',
  aiBaseUrl: '',
  aiFallbackProvider: 'openrouter',
  aiFallbackModel: 'openrouter/free',
  localOmniRouteEnabled: false,
  localOmniRouteBaseUrl: '',
  localOmniRouteModel: '',
  localOmniRouteFallbackEnabled: true,
  localOmniRouteFallbackModel: 'openrouter/free',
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
  autoSubmitVoice: true,
  voiceLanguage: 'bn-BD',
  voiceIdentifier: null,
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

/** Merge persisted settings; retired `tarmac` maps to Server AI. */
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
  if (String(partial.aiProvider ?? '') === 'tarmac' || String(merged.aiProvider) === 'tarmac') {
    merged.aiProvider = 'server';
    if (!partial.aiModel || partial.aiModel === 'best') merged.aiModel = 'openrouter/free';
    merged.aiBaseUrl = '';
  }
  // Retired OpenAI provider/GPT models must never survive a settings reload:
  // map persisted values from older installs onto the Server AI (Groq-first)
  // route so chat keeps working without a preset for the removed provider.
  if (String(partial.aiProvider ?? '') === 'openai' || String(merged.aiProvider) === 'openai') {
    merged.aiProvider = 'server';
    merged.aiBaseUrl = '';
  }
  if (String(partial.aiFallbackProvider ?? '') === 'openai' || String(merged.aiFallbackProvider) === 'openai') {
    merged.aiFallbackProvider = 'openrouter';
    merged.aiFallbackModel = 'openrouter/free';
  }
  if (/gpt/i.test(merged.aiModel ?? '')) merged.aiModel = 'openrouter/free';
  if (/gpt/i.test(merged.aiFallbackModel ?? '')) merged.aiFallbackModel = 'openrouter/free';
  try {
    if (merged.aiBaseUrl && new URL(merged.aiBaseUrl).hostname === 'api.openai.com') merged.aiBaseUrl = '';
  } catch { /* relative or empty base URL: nothing to clear */ }
  return merged;
}
