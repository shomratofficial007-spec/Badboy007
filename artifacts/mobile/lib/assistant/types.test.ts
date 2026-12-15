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
