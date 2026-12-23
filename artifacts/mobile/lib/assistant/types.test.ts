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
  // Screen-context auto-send is opt-in only; fresh installs keep the draft flow.
  assert.equal(DEFAULT_SETTINGS.screenContextAutoSend, false);
  assert.equal(mergeAssistantSettings({}).screenContextAutoSend, false);
  assert.equal(mergeAssistantSettings({ screenContextAutoSend: true }).screenContextAutoSend, true);
  // Fresh installs preselect the standard Badboy cloud voice (female Bangla preset).
  assert.equal(DEFAULT_SETTINGS.voiceIdentifier, 'edge:bn-BD-NabanitaNeural');
  assert.equal(DEFAULT_SETTINGS.voiceIdentifiersByLanguage?.bn, 'edge:bn-BD-NabanitaNeural');
  assert.equal(DEFAULT_SETTINGS.voiceIdentifiersByLanguage?.en, 'edge:en-US-AriaNeural');
});

test('mergeAssistantSettings migrates retired OpenAI provider and GPT models to Server AI/Groq', () => {
  const merged = mergeAssistantSettings({
    aiProvider: 'openai' as any,
    aiModel: 'gpt-4o-mini',
    aiBaseUrl: 'https://api.openai.com/v1',
    aiFallbackProvider: 'openai' as any,
    aiFallbackModel: 'gpt-4o',
  });
  assert.equal(merged.aiProvider, 'server');
  assert.equal(merged.aiModel, 'qwen/qwen3.8-27b');
  assert.equal(merged.aiBaseUrl, '');
  assert.equal(merged.aiFallbackProvider, 'groq');
  assert.equal(merged.aiFallbackModel, 'qwen/qwen3.8-27b');

  const groq = mergeAssistantSettings({ aiProvider: 'groq', aiModel: 'qwen/qwen3.8-27b' });
  assert.equal(groq.aiProvider, 'groq');
  assert.equal(groq.aiModel, 'qwen/qwen3.8-27b');

  // Retired host on a non-retired provider is cleared by hostname check.
  const retiredHost = mergeAssistantSettings({
    aiProvider: 'groq',
    aiModel: 'qwen/qwen3.8-27b',
    aiBaseUrl: 'https://api.openai.com/v1',
    aiFallbackProvider: 'gemini',
    aiFallbackModel: 'gpt-4o',
  });
  assert.equal(retiredHost.aiBaseUrl, '');
  assert.equal(retiredHost.aiFallbackProvider, 'gemini');
  assert.equal(retiredHost.aiFallbackModel, 'qwen/qwen3.8-27b');

  // Unparseable base URL is left untouched (hostname check cannot throw out).
  const invalidUrl = mergeAssistantSettings({
    aiProvider: 'groq',
    aiModel: 'qwen/qwen3.8-27b',
    aiBaseUrl: 'not a url',
  });
  assert.equal(invalidUrl.aiBaseUrl, 'not a url');
});

test('mergeAssistantSettings migrates retired OpenRouter provider, models and host to Server AI/Groq', () => {
  const merged = mergeAssistantSettings({
    aiProvider: 'openrouter' as any,
    aiModel: 'openrouter/free',
    aiBaseUrl: 'https://openrouter.ai/api/v1',
    aiFallbackProvider: 'openrouter' as any,
    aiFallbackModel: 'nvidia/nemotron-3.5-lightning:free',
    localOmniRouteFallbackModel: 'openrouter/free',
  });
  assert.equal(merged.aiProvider, 'server');
  assert.equal(merged.aiModel, 'qwen/qwen3.8-27b');
  assert.equal(merged.aiBaseUrl, '');
  assert.equal(merged.aiFallbackProvider, 'groq');
  assert.equal(merged.aiFallbackModel, 'qwen/qwen3.8-27b');
  assert.equal(merged.localOmniRouteFallbackModel, 'qwen/qwen3.8-27b');

  // Explicit retired catalog IDs on the current Server AI provider map to Groq qwen.
  const retiredModel = mergeAssistantSettings({
    aiProvider: 'server',
    aiModel: 'nvidia/nemotron-3.5-lightning:free',
    aiBaseUrl: 'https://api.groq.com/openai/v1',
  });
  assert.equal(retiredModel.aiModel, 'qwen/qwen3.8-27b');
  assert.equal(retiredModel.aiBaseUrl, 'https://api.groq.com/openai/v1');

  // The retired host is cleared even when the selected provider is current.
  const retiredHost = mergeAssistantSettings({
    aiProvider: 'groq',
    aiModel: 'qwen/qwen3.8-27b',
    aiBaseUrl: 'https://openrouter.ai/api/v1',
  });
  assert.equal(retiredHost.aiBaseUrl, '');
  assert.equal(retiredHost.aiProvider, 'groq');
  assert.equal(retiredHost.aiModel, 'qwen/qwen3.8-27b');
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

  // The exact retired alias still migrates even when the provider is custom.
  const exactRetired = mergeAssistantSettings({
    aiProvider: 'custom',
    aiBaseUrl: 'https://proxy.example.com/v1',
    aiModel: 'groq/free',
  });
  assert.equal(exactRetired.aiModel, 'qwen/qwen3.8-27b');

  // The local backup is Groq-only, so legacy free model IDs still migrate there.
  const localFree = mergeAssistantSettings({
    aiProvider: 'custom',
    aiBaseUrl: 'https://proxy.example.com/v1',
    aiModel: 'proxy/model',
    localOmniRouteFallbackModel: 'legacy/model:free',
  });
  assert.equal(localFree.localOmniRouteFallbackModel, 'qwen/qwen3.8-27b');
});

test('legacy developer engine selections migrate to Badboy Native', () => {
  assert.equal(mergeAssistantSettings({ developerEngine: 'copilot' }).developerEngine, 'native');
  assert.equal(mergeAssistantSettings({ developerEngine: 'auto' }).developerEngine, 'native');
  assert.equal(mergeAssistantSettings({ developerEngine: 'native' }).developerEngine, 'native');
  assert.equal(mergeAssistantSettings({ developerEngine: 'unknown' as never }).developerEngine, 'native');
  assert.equal(mergeAssistantSettings().developerEngine, 'native');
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
