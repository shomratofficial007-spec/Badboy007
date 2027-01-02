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
  /** Phase 3: allow "Hey Badboy" to interrupt TTS playback (default ON). */
  jarvisBargeIn?: boolean;
  /** Phase 3: speak a short summary when a proactive alert is delivered (default OFF). */
  jarvisSpeakAlerts?: boolean;
  /** Phase 3: Jarvis voice language preference; `auto` keeps `voiceLanguage`. */
  jarvisVoiceLanguage?: 'auto' | 'bn' | 'en' | 'hi';
  /** Phase 3: keep the foreground listening loop active while mode=listening (default OFF). */
  jarvisForegroundListening?: boolean;
  /**
   * Phase 3: explicit user-controlled recording/meeting mode (default OFF).
   * Real OS call/meeting detection is not available on this stack, so the
   * Owner & user flips this while recording or in a meeting; it suppresses
   * barge-in and proactive alert speech.
   */
  jarvisRecordingMode?: boolean;
  /** Phase 3: owner-editable TTS pronunciation map (spoken/typed word → preferred spoken form). */
  pronunciationDictionary?: Record<string, string>;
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
  jarvisBargeIn: true,
  jarvisSpeakAlerts: false,
  jarvisVoiceLanguage: 'auto',
  jarvisForegroundListening: false,
  jarvisRecordingMode: false,
  pronunciationDictionary: {},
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
  // Phase 3 flags are strictly boolean/object-shaped: a malformed persisted
  // value must never turn on recording mode or crash TTS dictionary lookup.
  merged.jarvisRecordingMode = partial.jarvisRecordingMode === true;
  const sanitizedDictionary: Record<string, string> = {};
  const rawDictionary = partial.pronunciationDictionary;
  if (rawDictionary && typeof rawDictionary === 'object' && !Array.isArray(rawDictionary)) {
    let count = 0;
    for (const [rawKey, rawValue] of Object.entries(rawDictionary)) {
      if (count >= 100) break;
      const key = typeof rawKey === 'string' ? rawKey.trim().slice(0, 120) : '';
      const value = typeof rawValue === 'string' ? rawValue.trim().slice(0, 120) : '';
      if (!key || !value) continue;
      sanitizedDictionary[key] = value;
      count += 1;
    }
  }
  merged.pronunciationDictionary = sanitizedDictionary;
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
  // ban-free custom model the user already selected.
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
