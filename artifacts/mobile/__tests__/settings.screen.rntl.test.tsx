import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';

import { DEFAULT_SETTINGS } from '@/lib/assistant/types';

const mockUpdateSettings = jest.fn();
const mockBack = jest.fn();
const mockSettings = { ...DEFAULT_SETTINGS, onlineAI: true, developerMode: false };
let mockRouteParams: Record<string, string> = {};

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack }),
  useLocalSearchParams: () => mockRouteParams,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));
jest.mock('@/hooks/useColors', () => ({
  useColors: () => ({
    background: '#000', foreground: '#fff', mutedForeground: '#aaa', primary: '#00d9ff',
    primaryForeground: '#000', card: '#111', border: '#333', input: '#444', destructive: '#f44',
    secondary: '#222', secondaryForeground: '#fff', accent: '#333', accentForeground: '#fff',
  }),
}));
jest.mock('@/context/AssistantContext', () => ({
  useAssistant: () => ({
    settings: mockSettings,
    updateSettings: mockUpdateSettings,
    clearChat: jest.fn(),
    expertReviewDraft: '',
    clearExpertReviewDraft: jest.fn(),
  }),
}));
jest.mock('@/context/OwnerAuthContext', () => ({
  useOwnerAuth: () => ({ authenticated: true, signOut: jest.fn() }),
}));
jest.mock('@/components/ProviderManagerSection', () => ({ ProviderManagerSection: () => null }));
jest.mock('@/lib/assistant/voice', () => {
  const catalog = [
    { id: 'edge:bn-BD-NabanitaNeural', edgeVoice: 'bn-BD-NabanitaNeural', language: 'bn-BD', gender: 'female', label: 'মহিলা কণ্ঠ · Nabanita' },
    { id: 'edge:bn-BD-PradeepNeural', edgeVoice: 'bn-BD-PradeepNeural', language: 'bn-BD', gender: 'male', label: 'পুরুষ কণ্ঠ · Pradeep' },
    { id: 'edge:en-US-AriaNeural', edgeVoice: 'en-US-AriaNeural', language: 'en-US', gender: 'female', label: 'Female · Aria' },
    { id: 'edge:en-US-GuyNeural', edgeVoice: 'en-US-GuyNeural', language: 'en-US', gender: 'male', label: 'Male · Guy' },
  ];
  return {
    VOICE_LANGUAGES: [{ code: 'bn-BD', label: 'বাংলা (বাংলাদেশ)' }],
    BADBOY_VOICE_CATALOG: catalog,
    badboyVoicePresetsForLanguage: jest.fn((language: string) => {
      const base = language.toLowerCase().split(/[-_]/)[0];
      const inGroup = catalog.filter((preset) => preset.language.toLowerCase().split(/[-_]/)[0] === base);
      return {
        female: inGroup.filter((preset) => preset.gender === 'female').slice(0, 3),
        male: inGroup.filter((preset) => preset.gender === 'male').slice(0, 3),
      };
    }),
    getAvailableSpeechVoices: jest.fn(async () => []),
    rememberVoiceForLanguage: jest.fn((value) => value),
    selectVoiceForLanguage: jest.fn(() => ({ preferences: {}, voiceIdentifier: null })),
    speak: jest.fn(),
    stopSpeaking: jest.fn(),
  };
});
jest.mock('@/lib/assistant/api', () => ({
  streamDeveloperAnalysis: jest.fn(), streamReply: jest.fn(),
  getGithubOAuthConfig: jest.fn(async () => ({ enabled: false, clientId: null })),
  getGithubOAuthStatus: jest.fn(async () => ({ enabled: false, connected: false })),
  startGithubOAuth: jest.fn(async () => ({ authorizeUrl: 'https://github.com/login/oauth/authorize?test=1' })),
  disconnectGithubOAuth: jest.fn(async () => ({ connected: false })),
}));
jest.mock('@/lib/assistant/developerData', () => ({
  addDeveloperProjectMemory: jest.fn(), deleteDeveloperProjectMemory: jest.fn(), getAnalysisProjectNotes: jest.fn(() => []),
  listDeveloperProjectMemory: jest.fn(async () => []), listDeveloperProjects: jest.fn(async () => []), saveDeveloperProject: jest.fn(),
}));
jest.mock('@/lib/assistant/expertReview', () => ({ buildExpertReviewPrompt: jest.fn(), inspectBadboyRepository: jest.fn() }));
jest.mock('@/lib/assistant/telegram', () => ({
  bindTelegramOwnerChat: jest.fn(), checkTelegramMessages: jest.fn(async () => []), connectTelegramBot: jest.fn(),
  disconnectTelegramBot: jest.fn(), getTelegramOwnerChatId: jest.fn(async () => null), hasTelegramBot: jest.fn(async () => false),
  parseTelegramOwnerCommand: jest.fn(), sendTelegramMessage: jest.fn(),
}));
jest.mock('@/lib/assistant/developer', () => ({
  previewGitHubChanges: jest.fn(), executeAgentTask: jest.fn(), generateDevelopmentPlan: jest.fn(), getGitHubToken: jest.fn(async () => null),
  getPluginRegistryStatus: jest.fn(() => []), getProjectBrainSummary: jest.fn(() => ({ name: 'Badboy', architecture: 'Worker', frameworks: [], apiEndpoints: [], knownLimitations: [] })),
  removeGitHubToken: jest.fn(), runAutoQASuite: jest.fn(() => ({})), saveGitHubToken: jest.fn(),
}));
jest.mock('@/lib/assistant/developerEngine', () => ({ resolveDeveloperEngine: jest.fn(() => ({ status: 'active', activeEngine: 'native' })) }));
jest.mock('@/lib/assistant/deviceControl', () => ({ openAllowedApp: jest.fn(), openCalendarDraft: jest.fn(), openDeviceSettings: jest.fn(), scheduleLocalReminder: jest.fn() }));
jest.mock('@/lib/assistant/jarvis', () => ({
  canDrawFloatingAssistant: jest.fn(() => false), openFloatingAssistantPermissionSettings: jest.fn(), startFloatingAssistant: jest.fn(), stopFloatingAssistant: jest.fn(),
  isScreenAwarenessEnabled: jest.fn(() => false), openScreenAwarenessSettings: jest.fn(),
  startScreenMonitoring: jest.fn(), stopScreenMonitoring: jest.fn(),
  getScreenMonitoringStatus: jest.fn(() => ({ active: false, intervalSec: 60, endsAtMs: 0, remainingMs: 0, captureCount: 0 })),
  readScreenMonitoringCaptures: jest.fn(async () => []), clearScreenMonitoringCaptures: jest.fn(),
}));

import SettingsScreen from '@/app/(tabs)/settings';

describe('SettingsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = {};
  });

  it('renders the category home and filters categories', async () => {
    const view = await render(<SettingsScreen />);
    expect(view.getByText('Settings')).toBeOnTheScreen();
    expect(view.getByLabelText('Search settings')).toBeOnTheScreen();

    await fireEvent.changeText(view.getByLabelText('Search settings'), 'voice');
    expect(view.getByLabelText('Go to Voice settings')).toBeOnTheScreen();
    expect(view.queryByLabelText('Go to Account settings')).not.toBeOnTheScreen();
  });

  it('opens a settings category and keeps its controls interactive', async () => {
    const view = await render(<SettingsScreen />);
    await fireEvent.press(view.getByLabelText('Go to Voice settings'));
    expect(view.getByText('Voice Control Center')).toBeOnTheScreen();
    expect(view.getByLabelText('Back to Settings categories')).toBeOnTheScreen();
  });

  it('opens the AI category directly from a section deep link', async () => {
    // Regression (device audit): Chat's provider/model cells deep-link with
    // ?section=ai but Settings ignored it for category selection, landing on
    // whatever category was left open in the tab.
    mockRouteParams = { section: 'ai' };
    const view = await render(<SettingsScreen />);

    expect(view.getByLabelText('Back to Settings categories')).toBeOnTheScreen();
    expect(view.queryByLabelText('Go to Voice settings')).not.toBeOnTheScreen();
    expect(view.getByText('AI Provider & Model')).toBeOnTheScreen();
  });
});
