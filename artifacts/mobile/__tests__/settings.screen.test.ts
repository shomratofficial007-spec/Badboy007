import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const currentWorkingDirectory = resolve(process.cwd());
const normalizedWorkingDirectory = currentWorkingDirectory.replace(/\\/g, '/');
const mobileRoot = normalizedWorkingDirectory.endsWith('/artifacts/mobile')
  ? currentWorkingDirectory
  : resolve(currentWorkingDirectory, 'artifacts/mobile');
const mobileModule = (path: string) => pathToFileURL(resolve(mobileRoot, path)).href;
import React from 'react';

const pressables: Array<{ label: string; onPress: () => void }> = [];
const switchHandlers: Array<{ label: string; onValueChange: (value: boolean) => void }> = [];
const alerts: Array<{ title: string; message: string; buttons: any[] }> = [];
const signOutCalls: string[] = [];
const clearChatCalls: string[] = [];
const settingsUpdates: unknown[] = [];
const inputHandlers: Array<{ label: string; placeholder: string; value?: string; onChangeText: (value: string) => void }> = [];
let expertReviewDraftValue = '';
let clearExpertReviewDraftCalls = 0;
const telegramCalls: Array<{ method: string; args: unknown[] }> = [];
const developerDataCalls: Array<{ method: string; args: unknown[] }> = [];
const developerAnalysisCalls: unknown[][] = [];
const agentTaskCalls: unknown[][] = [];
const githubCalls: Array<{ method: string; args: unknown[] }> = [];
const openedUrls: string[] = [];
let screenSettingsCalls = 0;
let agentTaskHandler = async (_prompt: string, _online: boolean, _confirmed: boolean) => ({
  state: 'completed', prompt: 'Search YouTube', summary: 'Search complete',
  detectedLanguage: 'en', requiresInternet: true,
  outputData: { action: 'open_youtube_search', query: 'Badboy AI' }, logs: ['Opened search'], latencyMs: 15,
});
let githubHandlers = {
  saveGitHubToken: async (_token: string) => {},
  removeGitHubToken: async () => {},
  previewGitHubChanges: async (_input: any) => ({ success: true, baseSha: 'preview-base-sha', files: [{ path: 'settings.tsx', exists: true, sha: 'file-sha', content: 'export const ready = true;' }] }),
  generateDevelopmentPlan: (_prompt: string) => ({
    title: 'Settings test plan', category: 'web', featureDescription: 'Improve Settings',
    filesToModify: ['settings.tsx'], tasks: [{ id: 'task-1', title: 'Add tests' }],
    securityNotes: 'No deploy without approval', branchName: 'test/settings-coverage',
  }),
};
let developerAnalysisHandler = async (
  _prompt: string, _context: string, _engine: string, onChunk: (chunk: string) => void,
) => {
  onChunk('Native analysis result');
  return { taskId: 'task-99' };
};
let developerDataHandlers = {
  listDeveloperTasks: async () => [] as any[],
  listDeveloperProjects: async () => [] as any[],
  saveDeveloperProject: async (_input: any) => ({ projectId: 'project-1', projectKey: 'badboy-main', name: 'Badboy' }),
  listDeveloperProjectMemory: async (_projectId: string) => [] as any[],
  addDeveloperProjectMemory: async (_input: any) => ({ memoryId: 'memory-2', saved: true }),
  deleteDeveloperProjectMemory: async (_memoryId: string) => ({ deleted: true }),
};
let telegramHandlers = {
  hasTelegramBot: async () => false,
  getTelegramOwnerChatId: async () => null,
  bindTelegramOwnerChat: async (_chatId: number) => {},
  parseTelegramOwnerCommand: (_text: string) => null,
  connectTelegramBot: async (_token: string) => ({ username: 'badboy_helper' }),
  disconnectTelegramBot: async () => {},
  checkTelegramMessages: async () => [] as any[],
  sendTelegramMessage: async (_text: string) => {},
};
const textContent = (node: any): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textContent).join(' ');
  if (React.isValidElement(node)) return textContent((node.props as any).children);
  return '';
};
const host = (tag: string) => function Host({ children, accessibilityLabel, placeholder, value, disabled, onPress, onValueChange, onChangeText }: any) {
  if (tag === 'button' && typeof onPress === 'function') pressables.push({ label: accessibilityLabel ?? textContent(children), onPress });
  if (typeof onValueChange === 'function') switchHandlers.push({ label: accessibilityLabel ?? '', onValueChange });
  if (typeof onChangeText === 'function') inputHandlers.push({ label: accessibilityLabel ?? '', placeholder: placeholder ?? '', value, onChangeText });
  return React.createElement(tag, {
    ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
    ...(placeholder ? { placeholder } : {}),
    ...(typeof disabled === 'boolean' ? { disabled } : {}),
  }, children);
};
const colors = {
  card: '#111', border: '#333', background: '#000', primary: '#00d9ff',
  primaryForeground: '#000', foreground: '#fff', mutedForeground: '#aaa',
  input: '#444', secondary: '#222', destructive: '#f44',
  secondaryForeground: '#fff', accent: '#333', accentForeground: '#fff',
};
const roadmap = {
  webApp: false, apkWorkflow: false, selfDevelopment: false, autonomousAgent: false,
  projectBrain: false, autoQA: false, pluginMarketplace: false, providerManager: false,
  automationHub: false, releaseRecovery: false, integrations: false, localMemoryControls: false,
};
const settings = {
  aiProvider: 'server', aiModel: 'qwen/qwen3.8-27b', aiBaseUrl: '', aiFallbackProvider: 'none', aiFallbackModel: '', floatingAssistantEnabled: false,
  personality: 'Helpful and concise', onlineAI: true, developerEngine: 'auto',
  theme: 'dark', autoImprove: false, developerMode: false,
  voiceProcessingConsent: false, voiceInputEnabled: true, voiceOutputEnabled: true,
  autoSpeakReplies: false, autoSubmitVoice: false, wakeWordEnabled: false,
  voiceLanguage: 'bn-BD', voiceIdentifier: null, roadmap,
};
mock.module('../assets/images/badboy-settings-avatar.jpg', { defaultExport: {} });
mock.module('expo-router', { namedExports: { useRouter: () => ({ back: () => {} }), useLocalSearchParams: () => ({}) } });

mock.module(mobileModule('components/ProviderManagerSection'), { namedExports: { ProviderManagerSection: () => null } });
mock.module(mobileModule('lib/assistant/jarvis'), { namedExports: { canDrawFloatingAssistant: () => false, openFloatingAssistantPermissionSettings: async () => {}, startFloatingAssistant: async () => {}, stopFloatingAssistant: async () => {}, isScreenAwarenessEnabled: () => false, openScreenAwarenessSettings: async () => { screenSettingsCalls += 1; }, startScreenMonitoring: async () => {}, stopScreenMonitoring: async () => {}, getScreenMonitoringStatus: () => ({ active: false, intervalSec: 60, endsAtMs: 0, remainingMs: 0, captureCount: 0 }), readScreenMonitoringCaptures: async () => [], clearScreenMonitoringCaptures: async () => {} } });

mock.module('react-native', {
  namedExports: {
    ActivityIndicator: () => React.createElement('span', null, 'loading'),
    Alert: { alert: (title: string, message: string, buttons: any[] = []) => alerts.push({ title, message, buttons }) },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Linking: { openURL: async (url: string) => { openedUrls.push(url); } },
    Image: host('img'),
    Platform: { OS: 'android' },
    Pressable: host('button'),
    ScrollView: host('main'),
    Share: { share: async () => ({ action: 'dismissedAction' }) },
    StyleSheet: { create: (value: unknown) => value },
    Switch: host('input'),
    Text: host('span'),
    TextInput: host('input'),
    View: host('section'),
  },
});
mock.module('@expo/vector-icons', { namedExports: { Feather: () => null } });

mock.module('react-native-safe-area-context', {
  namedExports: { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
});
mock.module(mobileModule('context/AssistantContext'), {
  namedExports: {
    useAssistant: () => ({
      settings, updateSettings: (value: unknown) => { settingsUpdates.push(value); }, clearChat: async () => { clearChatCalls.push('cleared'); },
      expertReviewDraft: expertReviewDraftValue, clearExpertReviewDraft: () => { clearExpertReviewDraftCalls += 1; },
    }),
  },
});
mock.module(mobileModule('context/OwnerAuthContext'), {
  namedExports: { useOwnerAuth: () => ({ authenticated: true, signOut: async () => { signOutCalls.push('signed-out'); } }) },
});
mock.module(mobileModule('hooks/useColors'), { namedExports: { useColors: () => colors } });
mock.module(mobileModule('lib/assistant/voice'), {
  namedExports: {
    VOICE_LANGUAGES: [
      { code: 'bn-BD', label: 'বাংলা (বাংলাদেশ)' },
      { code: 'en-US', label: 'English (US)' },
    ],
    getAvailableSpeechVoices: async () => [],
    BADBOY_VOICE_CATALOG: [
      { id: 'edge:bn-BD-NabanitaNeural', edgeVoice: 'bn-BD-NabanitaNeural', language: 'bn-BD', gender: 'female', label: 'মহিলা কণ্ঠ · Nabanita' },
      { id: 'edge:bn-BD-PradeepNeural', edgeVoice: 'bn-BD-PradeepNeural', language: 'bn-BD', gender: 'male', label: 'পুরুষ কণ্ঠ · Pradeep' },
      { id: 'edge:en-US-AriaNeural', edgeVoice: 'en-US-AriaNeural', language: 'en-US', gender: 'female', label: 'Female · Aria' },
      { id: 'edge:en-US-GuyNeural', edgeVoice: 'en-US-GuyNeural', language: 'en-US', gender: 'male', label: 'Male · Guy' },
    ],
    badboyVoicePresetsForLanguage: (language: string) => {
      const base = language.toLowerCase().split(/[-_]/)[0];
      const catalog = [
        { id: 'edge:bn-BD-NabanitaNeural', edgeVoice: 'bn-BD-NabanitaNeural', language: 'bn-BD', gender: 'female', label: 'মহিলা কণ্ঠ · Nabanita' },
        { id: 'edge:bn-BD-PradeepNeural', edgeVoice: 'bn-BD-PradeepNeural', language: 'bn-BD', gender: 'male', label: 'পুরুষ কণ্ঠ · Pradeep' },
        { id: 'edge:en-US-AriaNeural', edgeVoice: 'en-US-AriaNeural', language: 'en-US', gender: 'female', label: 'Female · Aria' },
        { id: 'edge:en-US-GuyNeural', edgeVoice: 'en-US-GuyNeural', language: 'en-US', gender: 'male', label: 'Male · Guy' },
      ];
      const inGroup = catalog.filter((preset) => preset.language.toLowerCase().split(/[-_]/)[0] === base);
      return {
        female: inGroup.filter((preset) => preset.gender === 'female').slice(0, 3),
        male: inGroup.filter((preset) => preset.gender === 'male').slice(0, 3),
      };
    },
    getVoiceLanguageGroup: (code: string) => code.toLowerCase().split(/[-_]/)[0],
    rememberVoiceForLanguage: (preferences: Record<string, string>, language: string, identifier: string | null) => {
      const next = { ...preferences };
      const key = language.toLowerCase().split(/[-_]/)[0];
      if (identifier) next[key] = identifier;
      else delete next[key];
      return next;
    },
    selectVoiceForLanguage: (preferences: Record<string, string>, currentLanguage: string, currentIdentifier: string | null, nextLanguage: string) => {
      const next = currentIdentifier
        ? { ...preferences, [currentLanguage.toLowerCase().split(/[-_]/)[0]]: currentIdentifier }
        : { ...preferences };
      return {
        preferences: next,
        voiceIdentifier: next[nextLanguage.toLowerCase().split(/[-_]/)[0]] ?? null,
      };
    },
    speak: async () => {},
    stopSpeaking: async () => {},
  },
});
mock.module(mobileModule('lib/assistant/api'), {
  namedExports: {
    streamDeveloperAnalysis: (...args: [string, string, string, (chunk: string) => void]) => {
      developerAnalysisCalls.push(args);
      return developerAnalysisHandler(...args);
    },
    streamReply: async () => {},
    getGithubOAuthConfig: async () => ({ enabled: false, clientId: null }),
    getGithubOAuthStatus: async () => ({ enabled: false, connected: false }),
    startGithubOAuth: async () => ({ authorizeUrl: 'https://github.com/login/oauth/authorize?test=1' }),
    disconnectGithubOAuth: async () => ({ connected: false }),
  },
});
mock.module(mobileModule('lib/assistant/developerData'), {
  namedExports: {
    addDeveloperProjectMemory: (...args: [any]) => { developerDataCalls.push({ method: 'addDeveloperProjectMemory', args }); return developerDataHandlers.addDeveloperProjectMemory(...args); },
    deleteDeveloperProjectMemory: (...args: [string]) => { developerDataCalls.push({ method: 'deleteDeveloperProjectMemory', args }); return developerDataHandlers.deleteDeveloperProjectMemory(...args); },
    getAnalysisProjectNotes: (memories: any[]) => memories
      .filter((memory) => memory.privacy_level !== 'sensitive')
      .map((memory) => ({ category: memory.category, content: memory.content, privacyLevel: memory.privacy_level })),
    listDeveloperProjectMemory: (...args: [string]) => { developerDataCalls.push({ method: 'listDeveloperProjectMemory', args }); return developerDataHandlers.listDeveloperProjectMemory(...args); },
    listDeveloperProjects: (...args: unknown[]) => { developerDataCalls.push({ method: 'listDeveloperProjects', args }); return developerDataHandlers.listDeveloperProjects(); },
    listDeveloperTasks: (...args: unknown[]) => { developerDataCalls.push({ method: 'listDeveloperTasks', args }); return developerDataHandlers.listDeveloperTasks(); },
    saveDeveloperProject: (...args: [any]) => { developerDataCalls.push({ method: 'saveDeveloperProject', args }); return developerDataHandlers.saveDeveloperProject(...args); },
  },
});
mock.module(mobileModule('lib/assistant/expertReview'), {
  namedExports: { buildExpertReviewPrompt: () => '', inspectBadboyRepository: async () => ({}) },
});
mock.module(mobileModule('lib/assistant/telegram'), {
  namedExports: {
    getTelegramOwnerChatId: (...args: unknown[]) => { telegramCalls.push({ method: 'getTelegramOwnerChatId', args }); return telegramHandlers.getTelegramOwnerChatId(); },
    bindTelegramOwnerChat: (...args: [number]) => { telegramCalls.push({ method: 'bindTelegramOwnerChat', args }); return telegramHandlers.bindTelegramOwnerChat(...args); },
    parseTelegramOwnerCommand: (text: string) => telegramHandlers.parseTelegramOwnerCommand(text),
    checkTelegramMessages: (...args: unknown[]) => { telegramCalls.push({ method: 'checkTelegramMessages', args }); return telegramHandlers.checkTelegramMessages(); },
    connectTelegramBot: (...args: [string]) => { telegramCalls.push({ method: 'connectTelegramBot', args }); return telegramHandlers.connectTelegramBot(...args); },
    disconnectTelegramBot: (...args: unknown[]) => { telegramCalls.push({ method: 'disconnectTelegramBot', args }); return telegramHandlers.disconnectTelegramBot(); },
    hasTelegramBot: (...args: unknown[]) => { telegramCalls.push({ method: 'hasTelegramBot', args }); return telegramHandlers.hasTelegramBot(); },
    sendTelegramMessage: (...args: [string]) => { telegramCalls.push({ method: 'sendTelegramMessage', args }); return telegramHandlers.sendTelegramMessage(...args); },
  },
});
mock.module(mobileModule('lib/assistant/developer'), {
  namedExports: {
    previewGitHubChanges: (...args: [any]) => { githubCalls.push({ method: 'previewGitHubChanges', args }); return githubHandlers.previewGitHubChanges(...args); },
    executeAgentTask: (...args: [string, boolean, boolean]) => { agentTaskCalls.push(args); return agentTaskHandler(...args); },
    generateDevelopmentPlan: (...args: [string]) => { githubCalls.push({ method: 'generateDevelopmentPlan', args }); return githubHandlers.generateDevelopmentPlan(...args); },
    getGitHubToken: async () => null,
    getPluginRegistryStatus: async () => ({}), getProjectBrainSummary: () => ({ name: 'Badboy AI', architecture: 'Worker + Expo', frameworks: ['Expo'], apiEndpoints: [], knownLimitations: [] }),
    removeGitHubToken: (...args: unknown[]) => { githubCalls.push({ method: 'removeGitHubToken', args }); return githubHandlers.removeGitHubToken(); },
    runAutoQASuite: async () => ({}),
    saveGitHubToken: (...args: [string]) => { githubCalls.push({ method: 'saveGitHubToken', args }); return githubHandlers.saveGitHubToken(...args); },
  },
});
mock.module(mobileModule('lib/assistant/developerEngine'), {
  namedExports: { resolveDeveloperEngine: () => ({ status: 'ready', activeEngine: 'native' }) },
});

const settingsScreenPromise = import('../app/(tabs)/settings');

test('Settings opens with a searchable, compact category index', async () => {
  const render = createSettingsHookHarness({ 52: null });
  const html = await render();
  assert.match(html, /BADBOY|Badboy/);
  assert.match(html, /Settings|সেটিংস/);
  assert.match(html, /Customize your Badboy AI experience/);
  assert.ok(inputHandlers.some((item) => item.placeholder === 'Search settings'));
  assert.doesNotMatch(html, /AI Provider &amp; Model|Owner Panel|Jarvis Assistant &amp; Quick Access/);
  for (const category of ['Account', 'AI', 'Appearance', 'Privacy', 'Developer', 'Jarvis', 'Voice', 'More']) {
    assert.ok(pressables.some((item) => item.label === `Go to ${category} settings`), `missing Settings category: ${category}`);
  }
  const search = inputHandlers.find((item) => item.label === 'Search settings');
  assert.ok(search, 'Settings search input is available');
  search.onChangeText('jarvis');
  const filtered = await render();
  assert.match(filtered, /Jarvis Assistant/);
  assert.doesNotMatch(filtered, /Account & Security|AI & Models|Voice & Device/);
  assert.ok(pressables.some((item) => item.label === 'Go to Jarvis settings'));

  const refreshedSearch = inputHandlers.find((item) => item.label === 'Search settings');
  assert.ok(refreshedSearch);
  refreshedSearch.onChangeText('wake word');
  const voiceMatches = await render();
  assert.ok(voiceMatches.includes('Voice & Device'));
  assert.ok(pressables.some((item) => item.label === 'Go to Voice settings'));

  const voiceSearch = inputHandlers.find((item) => item.label === 'Search settings');
  assert.ok(voiceSearch);
  voiceSearch.onChangeText('github');
  const developerMatches = await render();
  assert.ok(developerMatches.includes('Developer Mode'));
  assert.ok(pressables.some((item) => item.label === 'Go to Developer settings'));
});

test('Settings reveals Developer Agent and Project Brain controls when developer mode is enabled', async () => {
  settings.developerMode = true;
  const html = await createSettingsHookHarness({ 52: 'developer' })();
  assert.match(html, /Developer Agent|Developer Analysis|বিশ্লেষণ/);
  assert.match(html, /Project Brain|প্রজেক্ট ব্রেইন/);
  assert.match(html, /Auto QA|স্বয়ংক্রিয় পরীক্ষা/);
  assert.doesNotMatch(html, /Private D1 Task History|Technical Logs|পূর্ববর্তী ডেভেলপমেন্ট হিস্ট্রি|Task ID:/);
});

test('Settings exposes voice consent, input/output, auto-speak, auto-submit and wake-word controls', async () => {
  pressables.length = 0;
  switchHandlers.length = 0;
  settingsUpdates.length = 0;
  await createSettingsHookHarness({ 52: 'all' })();

  const enabledControls = [
    'Voice Processing Consent',
    'Voice Input',
    'Voice Output',
    'Auto Speak Replies',
    'Auto Submit Voice Input',
    'Hey Badboy Wake Word',
  ];
  for (const title of enabledControls) {
    const control = switchHandlers.find((item) => item.label === title);
    assert.ok(control, `missing Settings control: ${title}`);
    control.onValueChange(true);
  }
  // Wake-word toggle-on first clears the native Mic Exit latch
  // asynchronously, then flips the setting.
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(settingsUpdates.slice(0, 6), [
    { voiceProcessingConsent: true },
    { voiceInputEnabled: true },
    { voiceOutputEnabled: true },
    { autoSpeakReplies: true },
    { autoSubmitVoice: true },
    { wakeWordEnabled: true },
  ]);

  const english = pressables.find((item) => item.label.includes('English (US)'));
  assert.ok(english, 'English language option is rendered');
  english.onPress();
  assert.deepEqual(settingsUpdates.at(-1), {
    voiceLanguage: 'en-US',
    voiceIdentifier: null,
    voiceIdentifiersByLanguage: {},
  });
});

test('Settings preserves every roadmap preference and all selectable theme choices', async () => {
  pressables.length = 0;
  switchHandlers.length = 0;
  settingsUpdates.length = 0;
  await createSettingsHookHarness({ 52: 'all' })();

  const roadmapControls = [
    'Web Development', 'App Development', 'Self Development',
    'Autonomous Task Manager', 'Project Brain', 'Auto QA & Testing',
    'Plugin Marketplace', 'AI Provider Manager', 'Automation Hub',
    'Release & Recovery', 'App Integrations', 'Advanced Memory',
  ];
  for (const title of roadmapControls) {
    const control = switchHandlers.find((item) => item.label === title);
    assert.ok(control, `missing roadmap preference: ${title}`);
    control.onValueChange(true);
  }
  assert.deepEqual(settingsUpdates, [
    { roadmap: { ...roadmap, webDevelopment: true } },
    { roadmap: { ...roadmap, appDevelopment: true } },
    { roadmap: { ...roadmap, selfDevelopment: true } },
    { roadmap: { ...roadmap, autonomousAgent: true } },
    { roadmap: { ...roadmap, projectBrain: true } },
    { roadmap: { ...roadmap, autoQA: true } },
    { roadmap: { ...roadmap, pluginMarketplace: true } },
    { roadmap: { ...roadmap, providerManager: true } },
    { roadmap: { ...roadmap, automationHub: true } },
    { roadmap: { ...roadmap, releaseRecovery: true } },
    { roadmap: { ...roadmap, integrations: true } },
    { roadmap: { ...roadmap, localMemoryControls: true } },
  ]);

  const ocean = pressables.find((item) => item.label.includes('Ocean Blue'));
  assert.ok(ocean, 'Ocean theme is available');
  ocean.onPress();
  assert.deepEqual(settingsUpdates.at(-1), { theme: 'ocean' });
});


test('Settings saves the configured personality draft and uses the safe fallback for whitespace-only input', async () => {
  pressables.length = 0;
  settingsUpdates.length = 0;
  settings.personality = '  Speak naturally in Bangla  ';
  await createSettingsHookHarness({ 52: 'all' })();
  pressables.find((item) => item.label.includes('ব্যক্তিত্ব সংরক্ষণ'))?.onPress();
  assert.deepEqual(settingsUpdates.at(-1), { personality: 'Speak naturally in Bangla' });

  pressables.length = 0;
  settingsUpdates.length = 0;
  settings.personality = '   ';
  await createSettingsHookHarness({ 52: 'all' })();
  pressables.find((item) => item.label.includes('ব্যক্তিত্ব সংরক্ষণ'))?.onPress();
  assert.deepEqual(settingsUpdates.at(-1), { personality: 'Warm, clear, and practical.' });
});

test('Settings updates online AI and auto-improve independently in both directions', async () => {
  switchHandlers.length = 0;
  settingsUpdates.length = 0;
  await createSettingsHookHarness({ 52: 'all' })();

  const onlineAI = switchHandlers.find((item) => item.label === 'অনলাইন AI');
  const autoImprove = switchHandlers.find((item) => item.label === 'পরামর্শ দেখান');
  assert.ok(onlineAI);
  assert.ok(autoImprove);
  onlineAI.onValueChange(false);
  autoImprove.onValueChange(true);
  onlineAI.onValueChange(true);
  autoImprove.onValueChange(false);
  assert.deepEqual(settingsUpdates, [
    { onlineAI: false },
    { autoImprove: true },
    { onlineAI: true },
    { autoImprove: false },
  ]);
});

test('Settings supports every theme choice and the standard Badboy voice reset', async () => {
  pressables.length = 0;
  settingsUpdates.length = 0;
  await createSettingsHookHarness({ 52: 'all' })();

  const themes = [
    ['Badboy Neon Blue', 'badboy'], ['Badboy Violet', 'neon'], ['Ocean Blue', 'ocean'],
    ['Purple', 'purple'], ['Emerald', 'emerald'], ['Sunset', 'sunset'], ['Light', 'light'],
  ] as const;
  for (const [label, theme] of themes) {
    const option = pressables.find((item) => item.label.includes(label));
    assert.ok(option, 'missing theme option: ' + label);
    option.onPress();
    assert.deepEqual(settingsUpdates.at(-1), { theme });
  }

  // The old single "ডিফল্ট / Cloud voice" reset row is gone: the standard
  // Badboy female preset for the current language is the reset target now.
  const standardVoice = pressables.find((item) => item.label.includes('মহিলা কণ্ঠ · Nabanita'));
  assert.ok(standardVoice);
  standardVoice.onPress();
  assert.deepEqual(settingsUpdates.at(-1), {
    voiceIdentifier: 'edge:bn-BD-NabanitaNeural',
    voiceIdentifiersByLanguage: { bn: 'edge:bn-BD-NabanitaNeural' },
  });
});

test('Settings shows only the Badboy Native Developer Agent engine option', async () => {
  settings.developerMode = true;
  pressables.length = 0;
  settingsUpdates.length = 0;
  await createSettingsHookHarness({ 52: 'all' })();

  const option = pressables.find((item) => item.label.includes('Badboy Native'));
  assert.ok(option, 'missing engine option: Badboy Native');
  option.onPress();
  assert.deepEqual(settingsUpdates.at(-1), { developerEngine: 'native' });
  assert.equal(pressables.some((item) => item.label.includes('Copilot SDK')), false);
  assert.equal(pressables.some((item) => item.label.includes('Auto / Hybrid')), false);
});


test('Settings blank-input actions fail closed without calling services or changing settings', async () => {
  settings.developerMode = true;
  pressables.length = 0;
  settingsUpdates.length = 0;
  alerts.length = 0;
  await createSettingsHookHarness({ 52: 'all' })();

  const guardedActions = [
    'টাস্ক রান করুন',
    'Expert Review চালাও',
    'Analyze with selected engine',
    'প্ল্যান ও ওয়ার্কফ্লো তৈরি করুন',
    'টোকেন সংরক্ষণ করুন',
    'Bot সংযোগ করুন',
  ];
  for (const label of guardedActions) {
    const action = pressables.find((item) => item.label.includes(label));
    assert.ok(action, 'missing guarded action: ' + label);
    action.onPress();
  }
  assert.deepEqual(settingsUpdates, []);
  assert.deepEqual(alerts, []);
});


function visit(node: any): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(visit).join('');
  if (React.isValidElement(node)) {
    if (typeof node.type === 'function') return visit(node.type(node.props));
    return visit((node.props as any).children);
  }
  return '';
}

function createSettingsHookHarness(initialOverrides: Record<number, unknown> = {}, options: { runEffects?: boolean } = {}) {
  // Keep the historical test fixture indices stable while the Settings screen
  // adds new state for Telegram, voice search, reminders and device controls.
  const legacyStateIndexMap: Record<number, number> = {
    // Targets at/after the removed system voice-list states
    // (availableVoices + voiceListLoading, removed in #223) shift by -2;
    // 52 was the activeSettingsCategory hook, now at index 50.
    9: 10, 10: 11, 12: 17, 14: 19, 15: 20, 16: 21, 17: 22, 18: 23,
    24: 27, 25: 28, 26: 29, 27: 30, 28: 31, 29: 32, 32: 35,
    40: 41, 41: 42, 42: 43, 43: 44,
    52: 50,
  };
  const mappedOverrides: Record<number, unknown> = {};
  for (const [index, value] of Object.entries(initialOverrides)) {
    mappedOverrides[legacyStateIndexMap[Number(index)] ?? Number(index)] = value;
  }
  const categoryHookIndex = legacyStateIndexMap[52] ?? 52;
  if (!(String(categoryHookIndex) in mappedOverrides)) mappedOverrides[categoryHookIndex] = 'all';
  const slots: unknown[] = [];
  let cursor = 0;
  let effectsExecuted = false;
  const effects: Array<() => unknown> = [];
  const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  assert.ok(internals, 'React hook dispatcher internals are available in the test runtime');
  const dispatcher = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = index in mappedOverrides ? mappedOverrides[index] : initial;
      return [
        slots[index],
        (next: unknown) => {
          slots[index] = typeof next === 'function'
            ? (next as (previous: unknown) => unknown)(slots[index])
            : next;
        },
      ];
    },
    useRef(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index] as { current: unknown };
    },
    useEffect(effect: () => unknown) { if (!effectsExecuted) effects.push(effect); },
  };
  const render = async () => {
    cursor = 0;
    pressables.length = 0;
    inputHandlers.length = 0;
    switchHandlers.length = 0;
    const previous = internals.H;
    internals.H = dispatcher;
    try {
      const { default: SettingsScreen } = await settingsScreenPromise;
      const html = visit(SettingsScreen());
      if (options.runEffects && !effectsExecuted) {
        effectsExecuted = true;
        for (const effect of effects) effect();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      return html;
    } finally {
      internals.H = previous;
    }
  };
  return render;
}

test('Settings category rows open isolated mobile subpages and preserve every existing section', async () => {
  const render = createSettingsHookHarness({ 52: null });
  let html = await render();
  const categories = [
    { label: 'Account', visible: 'ACCOUNT', hidden: 'AI Provider' },
    { label: 'AI', visible: 'AI Provider', hidden: 'Jarvis Assistant' },
    { label: 'Appearance', visible: 'APPEARANCE', hidden: 'Owner Panel' },
    { label: 'Privacy', visible: 'PRIVACY', hidden: 'Jarvis Assistant' },
    { label: 'Developer', visible: 'DEVELOPER TOOLS', hidden: 'VOICE' },
    { label: 'Jarvis', visible: 'Jarvis Assistant', hidden: 'VOICE' },
    { label: 'Voice', visible: 'VOICE', hidden: 'APP MANAGEMENT' },
    { label: 'More', visible: 'APP MANAGEMENT', hidden: 'Jarvis Assistant' },
  ];
  for (const category of categories) {
    const row = pressables.find((item) => item.label === `Go to ${category.label} settings`);
    assert.ok(row, `category row missing: ${category.label}`);
    row.onPress();
    html = await render();
    assert.ok(html.includes(category.visible), `expected ${category.label} content`);
    assert.ok(!html.includes(category.hidden), `unexpected content from another category: ${category.label}`);
    assert.ok(pressables.some((item) => item.label === 'Back to Settings categories'));
    pressables.find((item) => item.label === 'Back to Settings categories')?.onPress();
    html = await render();
    assert.ok(inputHandlers.some((item) => item.placeholder === 'Search settings'));
  }
});

function resetTelegramState() {
  inputHandlers.length = 0;
  developerDataCalls.length = 0;
  developerAnalysisCalls.length = 0;
  agentTaskCalls.length = 0;
  githubCalls.length = 0;
  openedUrls.length = 0;
  agentTaskHandler = async (_prompt, _online, _confirmed) => ({
    state: 'completed', prompt: 'Search YouTube', summary: 'Search complete',
    detectedLanguage: 'en', requiresInternet: true,
    outputData: { action: 'open_youtube_search', query: 'Badboy AI' }, logs: ['Opened search'], latencyMs: 15,
  });
  githubHandlers = {
    saveGitHubToken: async (_token) => {},
    removeGitHubToken: async () => {},
    previewGitHubChanges: async (_input) => ({ success: true, baseSha: 'preview-base-sha', files: [{ path: 'settings.tsx', exists: true, sha: 'file-sha', content: 'export const ready = true;' }] }),
    generateDevelopmentPlan: (_prompt) => ({
      title: 'Settings test plan', category: 'web', featureDescription: 'Improve Settings',
      filesToModify: ['settings.tsx'], tasks: [{ id: 'task-1', title: 'Add tests' }],
      securityNotes: 'No deploy without approval', branchName: 'test/settings-coverage',
    }),
  };
  expertReviewDraftValue = '';
  clearExpertReviewDraftCalls = 0;
  developerAnalysisHandler = async (_prompt, _context, _engine, onChunk) => { onChunk('Native analysis result'); return { taskId: 'task-99' }; };
  developerDataHandlers = {
    listDeveloperTasks: async () => [],
    listDeveloperProjects: async () => [],
    saveDeveloperProject: async (_input: any) => ({ projectId: 'project-1', projectKey: 'badboy-main', name: 'Badboy' }),
    listDeveloperProjectMemory: async (_projectId: string) => [],
    addDeveloperProjectMemory: async (_input: any) => ({ memoryId: 'memory-2', saved: true }),
    deleteDeveloperProjectMemory: async (_memoryId: string) => ({ deleted: true }),
  };
  telegramCalls.length = 0;
  alerts.length = 0;
  telegramHandlers = {
    hasTelegramBot: async () => false,
    getTelegramOwnerChatId: async () => null,
    bindTelegramOwnerChat: async (_chatId: number) => {},
    parseTelegramOwnerCommand: (_text: string) => null,
    connectTelegramBot: async (_token: string) => ({ username: 'badboy_helper' }),
    disconnectTelegramBot: async () => {},
    checkTelegramMessages: async () => [] as any[],
    sendTelegramMessage: async (_text: string) => {},
  };
}

test('Settings Telegram flow confirms connection, loads inbox, sends a message and disconnects', async () => {
  resetTelegramState();
  const render = createSettingsHookHarness();
  await render();
  const tokenInput = inputHandlers.find((item) => item.label === 'Telegram bot token');
  assert.ok(tokenInput, 'Telegram token input is rendered');
  tokenInput.onChangeText('  123:abc  ');
  await render();

  pressables.find((item) => item.label.includes('Bot সংযোগ করুন'))?.onPress();
  assert.equal(alerts.at(-1)?.title, 'Telegram bot সংযোগ করবেন?');
  await alerts.at(-1)?.buttons.find((button) => button.text === 'সংযোগ করুন')?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  let html = await render();
  assert.match(html, /সংযুক্ত · @badboy_helper/);
  assert.deepEqual(telegramCalls.find((item) => item.method === 'connectTelegramBot')?.args, ['123:abc']);

  telegramHandlers.checkTelegramMessages = async () => [{
    id: 7, chatId: 88, sender: 'Owner', text: 'Hello Badboy', date: 100,
  }];
  pressables.find((item) => item.label.includes('Inbox দেখুন'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  html = await render();
  assert.match(html, /Hello Badboy/);
  assert.equal(telegramCalls.filter((item) => item.method === 'checkTelegramMessages').length, 1);

  const messageInput = inputHandlers.find((item) => item.placeholder === 'Bot-এ বার্তা লিখুন');
  assert.ok(messageInput);
  messageInput.onChangeText('  Reply from Badboy  ');
  await render();
  pressables.find((item) => item.label.includes('অনুমতি দিয়ে পাঠান'))?.onPress();
  assert.equal(alerts.at(-1)?.title, 'Telegram-এ পাঠাবেন?');
  await alerts.at(-1)?.buttons.find((button) => button.text === 'পাঠান')?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(telegramCalls.find((item) => item.method === 'sendTelegramMessage')?.args, ['Reply from Badboy']);

  pressables.find((item) => item.label.includes('Bot বিচ্ছিন্ন করুন'))?.onPress();
  assert.equal(alerts.at(-1)?.title, 'Telegram সংযোগ বিচ্ছিন্ন করবেন?');
  await alerts.at(-1)?.buttons.find((button) => button.text === 'বিচ্ছিন্ন করুন')?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  html = await render();
  assert.match(html, /নিজের bot token দিন/);
  assert.equal(telegramCalls.filter((item) => item.method === 'disconnectTelegramBot').length, 1);
});

test('Settings Telegram actions surface connection, inbox, send and disconnect failures', async () => {
  resetTelegramState();
  const render = createSettingsHookHarness();
  await render();
  const tokenInput = inputHandlers.find((item) => item.label === 'Telegram bot token');
  assert.ok(tokenInput);
  tokenInput.onChangeText('valid-token');
  await render();

  // Telegram connected state is the third useState slot in SettingsScreen.
  const connectedRender = createSettingsHookHarness({ 2: true });
  let html = await connectedRender();
  telegramHandlers.checkTelegramMessages = async () => { throw new Error('inbox unavailable'); };
  await connectedRender();
  pressables.find((item) => item.label.includes('Inbox দেখুন'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  html = await connectedRender();
  assert.match(html, /inbox unavailable/);

  telegramHandlers.sendTelegramMessage = async () => { throw new Error('send rejected'); };
  const messageInput = inputHandlers.find((item) => item.placeholder === 'Bot-এ বার্তা লিখুন');
  assert.ok(messageInput);
  messageInput.onChangeText('Message');
  await connectedRender();
  pressables.find((item) => item.label.includes('অনুমতি দিয়ে পাঠান'))?.onPress();
  await alerts.at(-1)?.buttons.find((button) => button.text === 'পাঠান')?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  html = await connectedRender();
  assert.match(html, /send rejected/);

  telegramHandlers.disconnectTelegramBot = async () => { throw new Error('secure storage failure'); };
  pressables.find((item) => item.label.includes('Bot বিচ্ছিন্ন করুন'))?.onPress();
  await alerts.at(-1)?.buttons.find((button) => button.text === 'বিচ্ছিন্ন করুন')?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  html = await connectedRender();
  assert.match(html, /Bot token মুছতে সমস্যা হয়েছে/);
});


const sampleProjectBrain = {
  name: 'Badboy AI',
  architecture: 'Cloudflare Worker + Expo mobile app',
  frameworks: ['React Native', 'TypeScript'],
  apiEndpoints: ['/api/assistant/chat'],
  knownLimitations: ['Copilot runtime remains disabled'],
};
const sampleProjectMemory = {
  memory_id: 'memory-1', owner_id: 'owner-1', project_id: 'project-1',
  category: 'project-note', content: 'Keep the existing voice features',
  source: 'owner', privacy_level: 'private', created_at: '2026-11-08', updated_at: '2026-11-08',
};

test('Settings Project Brain saves its real project summary into owner-scoped D1 and refreshes project list', async () => {
  resetTelegramState();
  developerDataHandlers.saveDeveloperProject = async (input) => ({
    projectId: 'project-1', projectKey: input.projectKey, name: input.name,
  });
  developerDataHandlers.listDeveloperProjects = async () => [{
    project_id: 'project-1', owner_id: 'owner-1', project_key: 'badboy-main',
    name: 'Badboy AI', summary: 'Existing project', created_at: '2026-11-08', updated_at: '2026-11-08',
  }];
  const render = createSettingsHookHarness({ 14: 'brain', 24: sampleProjectBrain });
  await render();
  pressables.find((item) => item.label.includes('Private D1-এ Project Brain সংরক্ষণ'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const saved = developerDataCalls.find((item) => item.method === 'saveDeveloperProject');
  assert.deepEqual(saved?.args, [{
    projectKey: 'badboy-main',
    name: 'Badboy AI',
    summary: ['Cloudflare Worker + Expo mobile app', 'React Native', 'TypeScript', '/api/assistant/chat', 'Copilot runtime remains disabled'].join('\n'),
  }]);
  assert.equal(developerDataCalls.filter((item) => item.method === 'listDeveloperProjects').length, 1);
});

test('Settings saves private project notes trimmed and reloads the selected project memory', async () => {
  resetTelegramState();
  developerDataHandlers.listDeveloperProjectMemory = async (projectId) => {
    assert.equal(projectId, 'project-1');
    return [sampleProjectMemory];
  };
  const render = createSettingsHookHarness({
    14: 'brain', 24: sampleProjectBrain, 41: 'project-1', 43: '  Preserve the original wake-word flow  ',
  });
  await render();
  pressables.find((item) => item.label.includes('Private Note সংরক্ষণ'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(developerDataCalls.find((item) => item.method === 'addDeveloperProjectMemory')?.args, [{
    projectId: 'project-1', category: 'project-note',
    content: 'Preserve the original wake-word flow', source: 'owner', privacyLevel: 'private',
  }]);
  const html = await render();
  assert.match(html, /Keep the existing voice features/);
});

test('Settings deletes only the selected private project note and handles D1 failures', async () => {
  resetTelegramState();
  const render = createSettingsHookHarness({
    14: 'brain', 24: sampleProjectBrain, 41: 'project-1', 42: [sampleProjectMemory],
  });
  await render();
  pressables.find((item) => item.label === 'Delete private project note')?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(developerDataCalls.find((item) => item.method === 'deleteDeveloperProjectMemory')?.args, ['memory-1']);
  assert.doesNotMatch(await render(), /Keep the existing voice features/);

  resetTelegramState();
  developerDataHandlers.saveDeveloperProject = async () => { throw new Error('D1 project write failed'); };
  const saveFailure = createSettingsHookHarness({ 14: 'brain', 24: sampleProjectBrain });
  await saveFailure();
  pressables.find((item) => item.label.includes('Private D1-এ Project Brain সংরক্ষণ'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(await saveFailure(), /D1 project write failed/);

  resetTelegramState();
  developerDataHandlers.addDeveloperProjectMemory = async () => { throw new Error('D1 memory write failed'); };
  const memoryFailure = createSettingsHookHarness({
    14: 'brain', 24: sampleProjectBrain, 41: 'project-1', 43: 'Private note',
  });
  await memoryFailure();
  pressables.find((item) => item.label.includes('Private Note সংরক্ষণ'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(await memoryFailure(), /D1 memory write failed/);

  resetTelegramState();
  developerDataHandlers.deleteDeveloperProjectMemory = async () => { throw new Error('D1 memory delete failed'); };
  const deleteFailure = createSettingsHookHarness({
    14: 'brain', 24: sampleProjectBrain, 41: 'project-1', 42: [sampleProjectMemory],
  });
  await deleteFailure();
  pressables.find((item) => item.label === 'Delete private project note')?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(await deleteFailure(), /D1 memory delete failed/);
});


test('Settings Developer Agent sends private but never sensitive Project Brain notes to Native analysis', async () => {
  resetTelegramState();
  settings.developerMode = true;
  settings.developerEngine = 'native';
  developerDataHandlers.listDeveloperProjectMemory = async () => [
    { ...sampleProjectMemory, content: 'Keep existing voice behavior', privacy_level: 'private' },
    { ...sampleProjectMemory, memory_id: 'memory-sensitive', content: 'Sensitive owner data', privacy_level: 'sensitive' },
  ];
  developerDataHandlers.listDeveloperTasks = async () => [{
    task_id: 'task-99', owner_id: 'owner-1', status: 'completed', engine: 'native',
    title: 'Review Settings', summary: 'Analysis finished', parent_task_id: null,
    created_at: '2026-11-08', updated_at: '2026-11-08',
  }];
  const render = createSettingsHookHarness({ 32: 'Review Settings coverage', 41: 'project-1' });
  await render();
  pressables.find((item) => item.label.includes('Analyze with selected engine'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const html = await render();
  assert.match(html, /Native analysis result/);
  assert.doesNotMatch(html, /Task ID:/);
  assert.equal(developerAnalysisCalls.length, 1);
  assert.equal(developerAnalysisCalls[0][2], 'native');
  const context = JSON.parse(String(developerAnalysisCalls[0][1]));
  assert.deepEqual(context.privateProjectNotes, [{
    category: 'project-note', content: 'Keep existing voice behavior', privacyLevel: 'private',
  }]);
  assert.doesNotMatch(String(developerAnalysisCalls[0][1]), /Sensitive owner data/);
  assert.equal(developerDataCalls.filter((item) => item.method === 'listDeveloperTasks').length, 0);
});

test('Settings Developer Agent runs a legacy Copilot selection on Badboy Native and reports empty or failed Native analysis', async () => {
  resetTelegramState();
  settings.developerMode = true;
  settings.developerEngine = 'copilot';
  const copilotRender = createSettingsHookHarness({ 32: 'Review Settings' });
  await copilotRender();
  pressables.find((item) => item.label.includes('Analyze with selected engine'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  let html = await copilotRender();
  assert.match(html, /Native analysis result/);
  assert.equal(developerAnalysisCalls.length, 1);

  resetTelegramState();
  settings.developerEngine = 'native';
  developerAnalysisHandler = async () => ({ taskId: 'task-empty' });
  const emptyRender = createSettingsHookHarness({ 32: 'Review Settings' });
  await emptyRender();
  pressables.find((item) => item.label.includes('Analyze with selected engine'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  html = await emptyRender();
  assert.match(html, /বিশ্লেষণ থেকে কোনো রিপোর্ট পাওয়া যায়নি/);

  resetTelegramState();
  developerDataHandlers.listDeveloperProjectMemory = async () => { throw new Error('Project notes unavailable'); };
  const errorRender = createSettingsHookHarness({ 32: 'Review Settings', 41: 'project-1' });
  await errorRender();
  pressables.find((item) => item.label.includes('Analyze with selected engine'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  html = await errorRender();
  assert.match(html, /Project notes unavailable/);
  assert.equal(developerAnalysisCalls.length, 0);
  assert.equal(developerDataCalls.filter((item) => item.method === 'listDeveloperTasks').length, 0);

  resetTelegramState();
  settings.developerEngine = 'native';
  developerAnalysisHandler = async () => { throw 'unexpected native analysis failure'; };
  const fallbackRender = createSettingsHookHarness({ 32: 'Review Settings' });
  await fallbackRender();
  pressables.find((item) => item.label.includes('Analyze with selected engine'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  html = await fallbackRender();
  assert.match(html, /Developer Agent analysis সম্পন্ন করা যায়নি/);
});

test('Settings lifecycle loads the owner integrations, handles storage and memory read failures, and consumes Expert Review drafts', async () => {
  resetTelegramState();
  settings.developerMode = true;
  expertReviewDraftValue = 'Review this saved chat draft';
  telegramHandlers.hasTelegramBot = async () => { throw new Error('secure storage unavailable'); };
  developerDataHandlers.listDeveloperProjects = async () => { throw new Error('project list unavailable'); };
  developerDataHandlers.listDeveloperProjectMemory = async () => { throw new Error('project memory unavailable'); };

  const render = createSettingsHookHarness({
    14: 'brain',
    24: sampleProjectBrain,
    41: 'project-1',
  }, { runEffects: true });
  await render();
  const html = await render();
  assert.match(html, /ফোনের নিরাপদ স্টোরেজ পরীক্ষা করা যায়নি/);
  assert.match(html, /project memory unavailable/);
  const reviewInput = inputHandlers.find((item) => item.placeholder.includes('Badboy-এর উত্তর'));
  assert.ok(reviewInput);
  assert.equal(reviewInput.value, 'Review this saved chat draft');
  assert.equal(clearExpertReviewDraftCalls, 1);
  assert.equal(telegramCalls.filter((item) => item.method === 'hasTelegramBot').length, 1);
  assert.equal(developerDataCalls.filter((item) => item.method === 'listDeveloperTasks').length, 0);
  assert.equal(developerDataCalls.filter((item) => item.method === 'listDeveloperProjects').length, 1);
  assert.equal(developerDataCalls.filter((item) => item.method === 'listDeveloperProjectMemory').length, 1);
});


const samplePlan = {
  title: 'Settings test plan', category: 'web', featureDescription: 'Improve Settings',
  filesToModify: ['settings.tsx'], tasks: [{ id: 'task-1', title: 'Add tests' }],
  securityNotes: 'No deploy without approval', branchName: 'test/settings-coverage',
};

test('Settings Agent renders permission and completed task states and opens only the confirmed YouTube action', async () => {
  resetTelegramState();
  settings.developerMode = true;
  const pending = {
    state: 'permission_pending', prompt: 'Search YouTube', summary: 'Waiting for approval',
    detectedLanguage: 'en', requiresInternet: true, confirmationMessage: 'Owner approval required',
    logs: ['Waiting for owner'],
  };
  const render = createSettingsHookHarness({ 12: pending });
  let html = await render();
  assert.match(html, /Owner approval required/);
  assert.match(html, /Waiting for owner/);
  pressables.find((item) => item.label.includes('অনুমতি দিন ও সম্পাদন করুন'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  html = await render();
  assert.match(html, /টাস্ক স্ট্যাটাস: COMPLETED/);
  assert.deepEqual(agentTaskCalls, [['Search YouTube', true, true]]);
  assert.deepEqual(openedUrls, ['https://www.youtube.com/results?search_query=Badboy%20AI']);

  const completed = {
    state: 'completed', prompt: 'Offline task', summary: 'Finished offline',
    detectedLanguage: 'bn', requiresInternet: false, logs: [],
  };
  html = await createSettingsHookHarness({ 12: completed })();
  assert.match(html, /Finished offline/);
  assert.doesNotMatch(html, /অনুমতি দিন ও সম্পাদন করুন/);
  assert.doesNotMatch(html, /ONLINE/);
});

test('Settings creates a trimmed development plan and blocks GitHub preview without a token', async () => {
  resetTelegramState();
  settings.developerMode = true;
  const planRender = createSettingsHookHarness({ 17: '  Improve Settings safely  ' });
  await planRender();
  pressables.find((item) => item.label.includes('প্ল্যান ও ওয়ার্কফ্লো তৈরি করুন'))?.onPress();
  let html = await planRender();
  assert.match(html, /Settings test plan/);
  assert.deepEqual(githubCalls.find((item) => item.method === 'generateDevelopmentPlan')?.args, ['Improve Settings safely']);

  const noTokenRender = createSettingsHookHarness({ 18: samplePlan });
  await noTokenRender();
  pressables.find((item) => item.label.includes('GitHub read-only preview দেখুন'))?.onPress();
  html = await noTokenRender();
  assert.match(html, /GitHub Personal Access Token প্রয়োজন/);
  assert.equal(githubCalls.filter((item) => item.method === 'previewGitHubChanges').length, 0);
});

test('Settings confirms a read-only GitHub preview and never creates a branch or PR', async () => {
  resetTelegramState();
  settings.developerMode = true;
  const successRender = createSettingsHookHarness({ 15: 'ghp_test-token', 18: samplePlan });
  await successRender();
  pressables.find((item) => item.label.includes('GitHub read-only preview দেখুন'))?.onPress();
  assert.equal(alerts.at(-1)?.title, 'GitHub read-only preview তৈরি করবেন?');
  await alerts.at(-1)?.buttons.find((button) => button.text === 'Preview দেখুন')?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  let html = await successRender();
  assert.doesNotMatch(html, /Read-only preview SHA:|No repository writes were performed|preview-base-sha/);
  assert.equal(alerts.at(-1)?.title, 'GitHub preview সম্পন্ন');
  assert.match(alerts.at(-1)?.message ?? '', /Base SHA: preview-base/);
  assert.match(alerts.at(-1)?.message ?? '', /কোনো branch, file বা PR তৈরি হয়নি/);
  assert.deepEqual(githubCalls.find((item) => item.method === 'previewGitHubChanges')?.args, [{
    githubToken: 'ghp_test-token', paths: samplePlan.filesToModify,
  }]);
  assert.equal(githubCalls.some((item) => item.method === 'createGitHubPullRequest'), false);

  resetTelegramState();
  settings.developerMode = true;
  githubHandlers.previewGitHubChanges = async () => ({
    success: false, error: 'GitHub permission denied', files: [],
  });
  const rejectedRender = createSettingsHookHarness({ 15: 'ghp_test-token', 18: samplePlan });
  await rejectedRender();
  pressables.find((item) => item.label.includes('GitHub read-only preview দেখুন'))?.onPress();
  await alerts.at(-1)?.buttons.find((button) => button.text === 'Preview দেখুন')?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  html = await rejectedRender();
  assert.match(html, /GitHub permission denied/);

  resetTelegramState();
  settings.developerMode = true;
  githubHandlers.previewGitHubChanges = async () => { throw new Error('GitHub API unavailable'); };
  const thrownRender = createSettingsHookHarness({ 15: 'ghp_test-token', 18: samplePlan });
  await thrownRender();
  pressables.find((item) => item.label.includes('GitHub read-only preview দেখুন'))?.onPress();
  await alerts.at(-1)?.buttons.find((button) => button.text === 'Preview দেখুন')?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  html = await thrownRender();
  assert.match(html, /GitHub API unavailable/);
});

test('Settings GitHub token save trims input and remove clears the connected state', async () => {
  resetTelegramState();
  settings.developerMode = true;
  const render = createSettingsHookHarness({ 16: '  ghp_example-9876  ' });
  await render();
  pressables.find((item) => item.label.includes('টোকেন সংরক্ষণ করুন'))?.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  let html = await render();
  assert.match(html, /GitHub PAT সংযুক্ত আছে/);
  assert.match(html, /••••9876/);
  assert.deepEqual(githubCalls.find((item) => item.method === 'saveGitHubToken')?.args, ['ghp_example-9876']);

  await pressables.find((item) => item.label.includes('টোকেন মুছুন'))?.onPress();
  html = await render();
  assert.ok(inputHandlers.some((item) => item.placeholder === 'ghp_xxxxxxxxxxxx'), 'empty GitHub token input is restored after removal');
  assert.equal(githubCalls.filter((item) => item.method === 'removeGitHubToken').length, 1);
  assert.equal(alerts.at(-1)?.title, 'মুছে ফেলা হয়েছে');
});


test('Settings renders Project Brain, Auto QA, plugin, Android and web views with real populated data', async () => {
  resetTelegramState();
  settings.developerMode = true;
  const project = {
    project_id: 'project-2', owner_id: 'owner-1', project_key: 'voice-memory',
    name: 'Voice Memory Assistant', summary: 'Local-first assistant', created_at: '2026-11-08', updated_at: '2026-11-08',
  };
  let html = await createSettingsHookHarness({
    14: 'brain', 24: sampleProjectBrain, 40: [project], 41: 'project-1', 42: [],
  })();
  assert.match(html, /Voice Memory Assistant/);
  assert.match(html, /Private Project Memory/);

  html = await createSettingsHookHarness({
    14: 'qa', 25: { details: ['TypeScript passed', 'Owner auth regression passed'] },
  })();
  assert.match(html, /Auto QA & ভ্যালিডেশন সুইট/);
  assert.match(html, /Owner auth regression passed/);

  html = await createSettingsHookHarness({
    14: 'plugins',
    26: [{ id: 'cloudflare-d1', name: 'Cloudflare D1', status: 'available', description: 'Private project storage' }],
  })();
  assert.match(html, /Plugin Marketplace & Tool Registry/);
  assert.match(html, /Cloudflare D1/);
  assert.match(html, /PRIVATE PROJECT STORAGE|Private project storage/);

  html = await createSettingsHookHarness({ 14: 'android' })();
  assert.match(html, /Android APK/);
  assert.match(html, /AAB বিল্ড কনফিগারেশন/);
  assert.match(html, /npx eas-cli build --platform android --profile preview/);

  html = await createSettingsHookHarness({ 14: 'web' })();
  assert.match(html, /Cloudflare Worker Hosting & Deploy/);
  assert.match(html, /pnpm run build && pnpm run deploy/);
});

test('Settings renders verified Expert Review evidence and reports the offline guard', async () => {
  resetTelegramState();
  settings.developerMode = true;
  const evidenceRender = createSettingsHookHarness({
    28: 'Expert report: preserve existing settings',
    29: { status: 'verified', filePaths: ['artifacts/mobile/app/(tabs)/settings.tsx'], note: 'Repository files inspected' },
  });
  const html = await evidenceRender();
  assert.match(html, /Repository: VERIFIED/);
  assert.match(html, /Repository files inspected/);
  assert.match(html, /Expert report: preserve existing settings/);
  assert.ok(pressables.some((item) => item.label.includes('রিপোর্ট শেয়ার করুন')));

  settings.onlineAI = false;
  const offlineHtml = await createSettingsHookHarness({ 27: 'Review this draft' })();
  assert.match(offlineHtml, /অনলাইন AI বন্ধ আছে। Expert Review চালাতে Online AI চালু করো।/);
  settings.onlineAI = true;
});

test('Settings lists and previews Badboy standard voices matching the selected language', async () => {
  resetTelegramState();
  settings.voiceLanguage = 'en-US';
  settings.voiceIdentifier = null;
  const render = createSettingsHookHarness({ 52: 'all' });
  const html = await render();
  // Badboy's own preset shelf replaces the Android system voice list.
  assert.match(html, /Female · Aria/);
  assert.match(html, /Male · Guy/);
  pressables.find((item) => item.label.includes('Female · Aria'))?.onPress();
  assert.deepEqual(settingsUpdates.at(-1), {
    voiceIdentifier: 'edge:en-US-AriaNeural',
    voiceIdentifiersByLanguage: { en: 'edge:en-US-AriaNeural' },
  });
  const updatesBeforePreview = settingsUpdates.length;
  pressables.find((item) => item.label.includes('নমুনা শুনুন: Female · Aria'))?.onPress();
  // Preview only plays the sample; it must not change the saved selection.
  assert.equal(settingsUpdates.length, updatesBeforePreview);
  settings.voiceLanguage = 'bn-BD';
  settings.voiceIdentifier = 'edge:bn-BD-NabanitaNeural';
});


test('Settings category index shows Jarvis Assistant first and opens its dedicated controls', async () => {
  resetTelegramState();
  pressables.length = 0;
  const render = createSettingsHookHarness({ 52: null });
  let html = await render();
  assert.match(html, /Jarvis Assistant/);
  const categoryLabels = pressables
    .map((item) => item.label)
    .filter((label) => label.startsWith('Go to '));
  assert.equal(categoryLabels[0], 'Go to Jarvis settings',
    'Jarvis Assistant is the first category so it is visible without scrolling');
  pressables.find((item) => item.label === 'Go to Jarvis settings')?.onPress();
  html = await render();
  assert.ok(html.includes('Jarvis Assistant & Quick Access'));
  assert.ok(pressables.some((item) => item.label.includes('Start Bubble')));
  assert.ok(pressables.some((item) => item.label.includes('Stop Bubble')));
});

test('Settings Jarvis controls request overlay permission and expose stop and screen-awareness actions', async () => {
  resetTelegramState();
  pressables.length = 0;
  alerts.length = 0;
  settingsUpdates.length = 0;
  screenSettingsCalls = 0;
  settings.floatingAssistantEnabled = false;

  await createSettingsHookHarness({ 52: 'jarvis' })();
  const startBubble = pressables.find((item) => item.label.includes('Start Bubble'));
  const stopBubble = pressables.find((item) => item.label.includes('Stop Bubble'));
  const configureScreen = pressables.find((item) => item.label.includes('Configure Screen Awareness'));
  assert.ok(startBubble, 'Start Bubble action is rendered');
  assert.ok(stopBubble, 'Stop Bubble action is rendered');
  assert.ok(configureScreen, 'Screen Awareness settings action is rendered');

  startBubble.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(alerts.at(-1)?.title, 'Permission প্রয়োজন');
  assert.match(alerts.at(-1)?.message ?? '', /Display over other apps/);

  stopBubble.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(settingsUpdates.at(-1), { floatingAssistantEnabled: false });

  configureScreen.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(alerts.at(-1)?.title, 'Screen Awareness permission');
  assert.match(alerts.at(-1)?.message ?? '', /long-press/);
  assert.match(alerts.at(-1)?.message ?? '', /best-effort/);
  alerts.at(-1)?.buttons[0]?.onPress?.();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(screenSettingsCalls, 1);
  assert.equal(alerts.some((item) => item.title === 'Accessibility Settings খোলা যায়নি'), false);
});
