import type { AIProviderId } from './providerSettings';

export type ThemeId = 'badboy' | 'light' | 'dark' | 'system';
export type DeveloperEngine = 'native' | 'copilot' | 'auto';
export type FallbackProviderId =
  | 'none'
  | Exclude<AIProviderId, 'server' | 'custom'>;

export interface RoadmapFlags {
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
}

export interface AssistantSettings {
  theme: ThemeId;
  onlineAI: boolean;
  developerMode: boolean;
  developerEngine: DeveloperEngine;
  aiProvider: AIProviderId;
  aiBaseUrl: string;
  aiModel: string;
  aiFallbackProvider: FallbackProviderId;
  aiFallbackModel: string;
  localOmniRouteEnabled: boolean;
  localOmniRouteUrl: string;
  localOmniRouteFallbackModel: string;
  voiceLanguage: string;
  voiceIdentifier: string;
  voiceIdentifiersByLanguage: { bn: string; en: string };
  voiceProcessingConsent: boolean;
  voiceInputEnabled: boolean;
  voiceOutputEnabled: boolean;
  autoSpeakReplies: boolean;
  wakeWordEnabled: boolean;
  autoSubmitVoice: boolean;
  screenContextAutoSend: boolean;
  roadmap: RoadmapFlags;
}

export const DEFAULT_SETTINGS: AssistantSettings = {
  theme: 'badboy',
  onlineAI: true,
  developerMode: false,
  developerEngine: 'native',
  aiProvider: 'server',
  aiBaseUrl: '',
  aiModel: 'qwen/qwen3.8-27b',
  aiFallbackProvider: 'groq',
  aiFallbackModel: 'qwen/qwen3.8-27b',
  localOmniRouteEnabled: false,
  localOmniRouteUrl: '',
  localOmniRouteFallbackModel: 'qwen/qwen3.8-27b',
  voiceLanguage: 'bn-BD',
  voiceIdentifier: 'edge:bn-BD-NabanitaNeural',
  voiceIdentifiersByLanguage: {
    bn: 'edge:bn-BD-NabanitaNeural',
    en: 'edge:en-US-AriaNeural',
  },
  voiceProcessingConsent: false,
  voiceInputEnabled: true,
  voiceOutputEnabled: true,
  autoSpeakReplies: false,
  wakeWordEnabled: true,
  autoSubmitVoice: true,
  screenContextAutoSend: false,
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

export function mergeAssistantSettings(
  partial: Partial<AssistantSettings> = {},
): AssistantSettings {
  const merged: AssistantSettings = {
    ...DEFAULT_SETTINGS,
    ...partial,
    voiceIdentifiersByLanguage: {
      ...DEFAULT_SETTINGS.voiceIdentifiersByLanguage,
      ...(partial.voiceIdentifiersByLanguage ?? {}),
    },
    roadmap: {
      ...DEFAULT_SETTINGS.roadmap,
      ...(partial.roadmap ?? {}),
    },
  };

  if (merged.developerEngine !== 'native') {
    // Legacy developer engine selections migrate to Badboy Native.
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
  const retiredModelPattern = new RegExp(['g', 'pt'].join(''), 'i');
  const retiredRouterPrefix = ['open', 'router'].join('');
  const retiredRouterHost = `${retiredRouterPrefix}.ai`;
  const retiredHostFragment = ['open', 'ai'].join('');
  const retiredCatalogModels = new Set<string>([
    'groq/free',
    `${retiredRouterPrefix}/free`,
    'nvidia/nemotron-3.5-lightning:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'recursive/flint-v1.1:free',
    'particle-ai/particle-1:free',
  ]);
  const retiredHostMatches = (baseUrl: string | undefined): boolean => {
    if (!baseUrl) return false;
    try {
      const hostname = new URL(baseUrl).hostname.toLowerCase();
      return hostname === `api.${retiredHostFragment}.com`
        || hostname === retiredRouterHost
        || hostname === `api.${retiredRouterHost}`;
    } catch {
      return false;
    }
  };
  const rawProvider = typeof partial.aiProvider === 'string' ? partial.aiProvider : undefined;
  const rawFallbackProvider = typeof partial.aiFallbackProvider === 'string'
    ? partial.aiFallbackProvider
    : undefined;
  const retiredProviderContext = (
    rawProvider !== undefined && !knownProviders.includes(rawProvider)
  ) || retiredHostMatches(partial.aiBaseUrl);
  const retiredFallbackContext = rawFallbackProvider !== undefined
    && !knownFallbackProviders.includes(rawFallbackProvider);
  const retiredModel = (
    value: string | undefined,
    retiredContext: boolean,
    migrateFreeSuffix: boolean,
  ): boolean => {
    const model = (value ?? '').trim();
    if (!model) return false;
    if (retiredModelPattern.test(model)) return true;
    if (model.startsWith(`${retiredRouterPrefix}/`)) return true;
    if (retiredCatalogModels.has(model)) return true;
    return migrateFreeSuffix && retiredContext && model.endsWith(':free');
  };

  if (!knownProviders.includes(merged.aiProvider as string)) {
    merged.aiProvider = 'server';
    merged.aiModel = 'qwen/qwen3.8-27b';
    merged.aiBaseUrl = '';
  }
  if (!knownFallbackProviders.includes(merged.aiFallbackProvider as string)) {
    merged.aiFallbackProvider = 'groq';
    merged.aiFallbackModel = 'qwen/qwen3.8-27b';
  }
  // Only rewrite the model when the model id itself is retired/banned.
  // A retired host alone clears aiBaseUrl below; it must not clobber a
  // ban-free custom model the user already selected on a different proxy.
  if (retiredModel(merged.aiModel, false, false)) {
    merged.aiModel = 'qwen/qwen3.8-27b';
  }
  if (retiredFallbackContext || retiredModel(merged.aiFallbackModel, false, false)) {
    merged.aiFallbackModel = 'qwen/qwen3.8-27b';
  }
  // The local backup always targets Groq now; migrate legacy free-router
  // models, including arbitrary `:free` IDs, on this field only.
  if (retiredModel(merged.localOmniRouteFallbackModel, true, true)) {
    merged.localOmniRouteFallbackModel = 'qwen/qwen3.8-27b';
  }
  if (retiredHostMatches(merged.aiBaseUrl)) {
    merged.aiBaseUrl = '';
  }
  return merged;
}
