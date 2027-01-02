import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SETTINGS, mergeAssistantSettings } from './types';

test('default assistant settings preserve Badboy identity, Bangla voice and privacy-safe defaults', () => {
  assert.equal(DEFAULT_SETTINGS.theme, 'badboy');
  assert.equal(DEFAULT_SETTINGS.voiceLanguage, 'bn-BD');
  assert.equal(DEFAULT_SETTINGS.onlineAI, true);
  assert.equal(DEFAULT_SETTINGS.developerMode, false);
  assert.equal(DEFAULT_SETTINGS.developerEngine, 'native');
  assert.equal(DEFAULT_SETTINGS.aiModel, 'qwen/qwen3.8-27b');
  assert.equal(DEFAULT_SETTINGS.aiFallbackProvider, 'groq');
  assert.equal(DEFAULT_SETTINGS.aiFallbackModel, 'qwen/qwen3.8-27b');
  assert.equal(DEFAULT_SETTINGS.voiceProcessingConsent, false);
  assert.equal(DEFAULT_SETTINGS.voiceInputEnabled, true);
  assert.equal(DEFAULT_SETTINGS.voiceOutputEnabled, true);
  assert.equal(DEFAULT_SETTINGS.autoSpeakReplies, false);
  assert.equal(DEFAULT_SETTINGS.wakeWordEnabled, true);
  assert.equal(DEFAULT_SETTINGS.autoSubmitVoice, true);
  assert.equal(DEFAULT_SETTINGS.screenContextAutoSend, false);
  assert.equal(mergeAssistantSettings({}).screenContextAutoSend, false);
  assert.equal(mergeAssistantSettings({ screenContextAutoSend: true }).screenContextAutoSend, true);
  assert.equal(DEFAULT_SETTINGS.voiceIdentifier, 'edge:bn-BD-NabanitaNeural');
  assert.equal(DEFAULT_SETTINGS.voiceIdentifiersByLanguage?.bn, 'edge:bn-BD-NabanitaNeural');
  assert.equal(DEFAULT_SETTINGS.voiceIdentifiersByLanguage?.en, 'edge:en-US-AriaNeural');
});

test('mergeAssistantSettings migrates retired vendor provider and banned model fragments to Server AI', () => {
  const retiredVendor = ['open', 'ai'].join('');
  const bannedFragment = ['g', 'pt'].join('');
  const merged = mergeAssistantSettings({
    aiProvider: retiredVendor as any,
    aiModel: `${bannedFragment}-4o-mini`,
    aiBaseUrl: `https://api.${retiredVendor}.com/v1`,
    aiFallbackProvider: retiredVendor as any,
    aiFallbackModel: `${bannedFragment}-4o`,
  });
  assert.equal(merged.aiProvider, 'server');
  assert.equal(merged.aiModel, 'qwen/qwen3.8-27b');
  assert.equal(merged.aiBaseUrl, '');
  assert.equal(merged.aiFallbackProvider, 'groq');
  assert.equal(merged.aiFallbackModel, 'qwen/qwen3.8-27b');

  const groq = mergeAssistantSettings({ aiProvider: 'groq', aiModel: 'qwen/qwen3.8-27b' });
  assert.equal(groq.aiProvider, 'groq');
  assert.equal(groq.aiModel, 'qwen/qwen3.8-27b');

  const retiredHost = mergeAssistantSettings({
    aiProvider: 'groq',
    aiModel: 'qwen/qwen3.8-27b',
    aiBaseUrl: `https://api.${retiredVendor}.com/v1`,
    aiFallbackProvider: 'gemini',
    aiFallbackModel: `${bannedFragment}-4o`,
  });
  assert.equal(retiredHost.aiBaseUrl, '');
  assert.equal(retiredHost.aiFallbackProvider, 'gemini');
  assert.equal(retiredHost.aiFallbackModel, 'qwen/qwen3.8-27b');
  assert.equal(retiredHost.aiModel, 'qwen/qwen3.8-27b');

  const invalidUrl = mergeAssistantSettings({
    aiProvider: 'groq',
    aiModel: 'qwen/qwen3.8-27b',
    aiBaseUrl: 'not a url',
  });
  assert.equal(invalidUrl.aiBaseUrl, 'not a url');
});

test('mergeAssistantSettings migrates retired router provider, models and host to Server AI', () => {
  const retiredRouterPrefix = ['open', 'router'].join('');
  const merged = mergeAssistantSettings({
    aiProvider: retiredRouterPrefix as any,
    aiModel: `${retiredRouterPrefix}/free`,
    aiBaseUrl: `https://${retiredRouterPrefix}.ai/api/v1`,
    aiFallbackProvider: retiredRouterPrefix as any,
    aiFallbackModel: 'nvidia/nemotron-3.5-lightning:free',
    localOmniRouteFallbackModel: `${retiredRouterPrefix}/free`,
  });
  assert.equal(merged.aiProvider, 'server');
  assert.equal(merged.aiModel, 'qwen/qwen3.8-27b');
  assert.equal(merged.aiBaseUrl, '');
  assert.equal(merged.aiFallbackProvider, 'groq');
  assert.equal(merged.aiFallbackModel, 'qwen/qwen3.8-27b');
  assert.equal(merged.localOmniRouteFallbackModel, 'qwen/qwen3.8-27b');

  const retiredModel = mergeAssistantSettings({
    aiProvider: 'server',
    aiModel: 'nvidia/nemotron-3.5-lightning:free',
    aiBaseUrl: 'https://api.groq.com/openai/v1',
  });
  assert.equal(retiredModel.aiModel, 'qwen/qwen3.8-27b');
  assert.equal(retiredModel.aiBaseUrl, 'https://api.groq.com/openai/v1');

  const retiredHost = mergeAssistantSettings({
    aiProvider: 'groq',
    aiModel: 'qwen/qwen3.8-27b',
    aiBaseUrl: `https://${retiredRouterPrefix}.ai/api/v1`,
  });
  assert.equal(retiredHost.aiBaseUrl, '');
  assert.equal(retiredHost.aiProvider, 'groq');
  assert.equal(retiredHost.aiModel, 'qwen/qwen3.8-27b');
});

test('ban-free custom model persists across merge (save → read → restart equivalent)', () => {
  const first = mergeAssistantSettings({
    aiProvider: 'custom',
    aiBaseUrl: 'https://proxy.example.com/v1',
    aiModel: 'my-custom-model',
  });
  assert.equal(first.aiProvider, 'custom');
  assert.equal(first.aiBaseUrl, 'https://proxy.example.com/v1');
  assert.equal(first.aiModel, 'my-custom-model');

  const second = mergeAssistantSettings({
    aiProvider: first.aiProvider,
    aiBaseUrl: first.aiBaseUrl,
    aiModel: first.aiModel,
  });
  assert.equal(second.aiModel, 'my-custom-model');
  assert.equal(second.aiProvider, 'custom');
  assert.equal(second.aiBaseUrl, 'https://proxy.example.com/v1');

  const third = mergeAssistantSettings({
    aiProvider: second.aiProvider,
    aiBaseUrl: second.aiBaseUrl,
    aiModel: second.aiModel,
    theme: 'badboy',
    onlineAI: true,
  });
  assert.equal(third.aiModel, 'my-custom-model');
});

test('retired host alone does not rewrite a ban-free custom model', () => {
  const retiredRouterPrefix = ['open', 'router'].join('');
  const merged = mergeAssistantSettings({
    aiProvider: 'custom',
    aiBaseUrl: `https://${retiredRouterPrefix}.ai/api/v1`,
    aiModel: 'my-custom-model',
  });
  assert.equal(merged.aiBaseUrl, '');
  assert.equal(merged.aiModel, 'my-custom-model');
  assert.equal(merged.aiProvider, 'custom');
});

test('banned model fragment is rewritten; ban-free ids are not', () => {
  const bannedFragment = ['g', 'pt'].join('');
  const banned = mergeAssistantSettings({
    aiProvider: 'custom',
    aiBaseUrl: 'https://proxy.example.com/v1',
    aiModel: `something-${bannedFragment}-mini`,
  });
  assert.equal(banned.aiModel, 'qwen/qwen3.8-27b');

  const ok = mergeAssistantSettings({
    aiProvider: 'custom',
    aiBaseUrl: 'https://proxy.example.com/v1',
    aiModel: 'proxy/llama-3.3-70b',
  });
  assert.equal(ok.aiModel, 'proxy/llama-3.3-70b');
});

test('mergeAssistantSettings preserves valid custom proxy models on load and save', () => {
  const customGroqNamespace = mergeAssistantSettings({
    aiProvider: 'custom',
    aiBaseUrl: 'https://proxy.example.com/v1',
    aiModel: 'groq/llama-3.3-70b-versatile',
    aiFallbackProvider: 'groq',
    aiFallbackModel: 'my-provider/model:free',
  });
  assert.equal(customGroqNamespace.aiProvider, 'custom');
  assert.equal(customGroqNamespace.aiBaseUrl, 'https://proxy.example.com/v1');
  assert.equal(customGroqNamespace.aiModel, 'groq/llama-3.3-70b-versatile');
  assert.equal(customGroqNamespace.aiFallbackModel, 'my-provider/model:free');

  const customFreeModel = mergeAssistantSettings({
    aiProvider: 'custom',
    aiBaseUrl: 'https://proxy.example.com/v1',
    aiModel: 'proxy/model:free',
  });
  assert.equal(customFreeModel.aiModel, 'proxy/model:free');

  const exactRetired = mergeAssistantSettings({
    aiProvider: 'custom',
    aiBaseUrl: 'https://proxy.example.com/v1',
    aiModel: 'groq/free',
  });
  assert.equal(exactRetired.aiModel, 'qwen/qwen3.8-27b');

  const localFree = mergeAssistantSettings({
    aiProvider: 'custom',
    aiBaseUrl: 'https://proxy.example.com/v1',
    aiModel: 'proxy/model',
    localOmniRouteFallbackModel: 'legacy/model:free',
  });
  assert.equal(localFree.localOmniRouteFallbackModel, 'qwen/qwen3.8-27b');
});

test('knownProviders list has no retired consumer vendors as active ids', () => {
  const known = [
    'server', 'gemini', 'groq', 'together', 'cerebras',
    'sambanova', 'mistral', 'cloudflare', 'cohere', 'nvidia', 'custom',
  ];
  for (const id of known) {
    const merged = mergeAssistantSettings({ aiProvider: id as any, aiModel: 'qwen/qwen3.8-27b' });
    assert.equal(merged.aiProvider, id);
  }
  const retiredRouterPrefix = ['open', 'router'].join('');
  const retiredVendor = ['open', 'ai'].join('');
  assert.equal(mergeAssistantSettings({ aiProvider: retiredRouterPrefix as any }).aiProvider, 'server');
  assert.equal(mergeAssistantSettings({ aiProvider: retiredVendor as any }).aiProvider, 'server');
});

test('legacy developer engine selections migrate to Badboy Native', () => {
  assert.equal(mergeAssistantSettings({ developerEngine: 'copilot' }).developerEngine, 'native');
  assert.equal(mergeAssistantSettings({ developerEngine: 'auto' }).developerEngine, 'native');
  assert.equal(mergeAssistantSettings({ developerEngine: 'native' }).developerEngine, 'native');
  assert.equal(mergeAssistantSettings({ developerEngine: 'unknown' as never }).developerEngine, 'native');
  assert.equal(mergeAssistantSettings().developerEngine, 'native');
});

test('Phase 3 recording mode and pronunciation dictionary defaults are honest and sanitized', () => {
  assert.equal(DEFAULT_SETTINGS.jarvisRecordingMode, false);
  assert.equal(DEFAULT_SETTINGS.pronunciationDictionary && Object.keys(DEFAULT_SETTINGS.pronunciationDictionary).length, 0);

  const merged = mergeAssistantSettings({
    jarvisRecordingMode: 'yes' as never,
    pronunciationDictionary: {
      ' Badboy ': ' ব্যাডবয় ',
      empty: '   ',
      '': 'skip',
      number: 5 as never,
    },
  });
  assert.equal(merged.jarvisRecordingMode, false);
  assert.deepEqual(merged.pronunciationDictionary, { Badboy: 'ব্যাডবয়' });

  const enabled = mergeAssistantSettings({ jarvisRecordingMode: true });
  assert.equal(enabled.jarvisRecordingMode, true);
  assert.deepEqual(mergeAssistantSettings({ pronunciationDictionary: [] as never }).pronunciationDictionary, {});
});

test('default roadmap keeps all planned Badboy capabilities explicitly enabled', () => {
  assert.deepEqual(DEFAULT_SETTINGS.roadmap, {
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
  });
});
