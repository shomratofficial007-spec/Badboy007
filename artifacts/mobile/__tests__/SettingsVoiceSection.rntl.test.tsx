import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';

import { SettingsVoiceSection } from '@/components/settings/SettingsVoiceSection';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }));
jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: jest.fn(),
    back: jest.fn(),
    replace: jest.fn(),
    canGoBack: () => true,
  }),
}));

jest.mock('@/lib/assistant/voice', () => {
  const catalog = [
    { id: 'edge:bn-BD-NabanitaNeural', edgeVoice: 'bn-BD-NabanitaNeural', language: 'bn-BD', gender: 'female', label: 'মহিলা কণ্ঠ · Nabanita' },
    { id: 'edge:bn-BD-PradeepNeural', edgeVoice: 'bn-BD-PradeepNeural', language: 'bn-BD', gender: 'male', label: 'পুরুষ কণ্ঠ · Pradeep' },
    { id: 'edge:en-US-AriaNeural', edgeVoice: 'en-US-AriaNeural', language: 'en-US', gender: 'female', label: 'Female · Aria' },
    { id: 'edge:en-US-GuyNeural', edgeVoice: 'en-US-GuyNeural', language: 'en-US', gender: 'male', label: 'Male · Guy' },
  ];
  return {
    VOICE_LANGUAGES: [
      { code: 'bn-BD', label: 'বাংলা (বাংলাদেশ)' },
      { code: 'en-US', label: 'English (US)' },
    ],
    BADBOY_VOICE_CATALOG: catalog,
    badboyVoicePresetsForLanguage: jest.fn((language: string) => {
      const base = language.toLowerCase().split(/[-_]/)[0];
      const inGroup = catalog.filter((preset) => preset.language.toLowerCase().split(/[-_]/)[0] === base);
      return {
        female: inGroup.filter((preset) => preset.gender === 'female').slice(0, 3),
        male: inGroup.filter((preset) => preset.gender === 'male').slice(0, 3),
      };
    }),
    rememberVoiceForLanguage: jest.fn((preferences, language, identifier) => ({
      ...preferences,
      [language]: identifier,
    })),
    selectVoiceForLanguage: jest.fn(() => ({
      voiceIdentifier: 'voice-1',
      preferences: { 'bn-BD': 'voice-1' },
    })),
    speak: jest.fn(),
    stopSpeaking: jest.fn(),
  };
});

jest.mock('@/lib/assistant/voiceSelfTest', () => ({
  describeBanglaVoiceAvailability: jest.fn(() => 'বাংলা Badboy voice আছে (mock)।'),
  runVoiceSelfTest: jest.fn(({ onStatus }) => {
    onStatus('ok', 'টেস্ট সফল — কণ্ঠ শোনা গেছে।');
  }),
}));

const colors = {
  card: '#111',
  border: '#333',
  background: '#000',
  primary: '#00d9ff',
  primaryForeground: '#000',
  foreground: '#fff',
  mutedForeground: '#aaa',
  input: '#444',
  secondary: '#222',
  secondaryForeground: '#fff',
  accent: '#333',
  accentForeground: '#fff',
  destructive: '#f44',
};

const settings = {
  voiceProcessingConsent: true,
  voiceInputEnabled: true,
  voiceOutputEnabled: true,
  autoSpeakReplies: false,
  autoSubmitVoice: false,
  wakeWordEnabled: false,
  voiceLanguage: 'bn-BD',
  voiceIdentifier: 'edge:bn-BD-NabanitaNeural',
  voiceIdentifiersByLanguage: {},
};

function renderSection(overrides: Record<string, unknown> = {}) {
  const props = {
    colors,
    settings,
    languageSearch: '',
    reminderTitle: 'কাজ',
    reminderBody: 'বিস্তারিত',
    reminderAt: '2026-12-06T10:00',
    deviceActionBusy: false,
    deviceActionError: null,
    updateSettings: jest.fn(),
    onChangeLanguageSearch: jest.fn(),
    onChangeReminderTitle: jest.fn(),
    onChangeReminderBody: jest.fn(),
    onChangeReminderAt: jest.fn(),
    onRunDeviceAction: jest.fn(),
    onScheduleReminder: jest.fn(),
    onCalendarDraft: jest.fn(),
    openAllowedApp: jest.fn(async () => {}),
    openDeviceSettings: jest.fn(async () => {}),
    ...overrides,
  };
  return { props, view: render(<SettingsVoiceSection {...(props as any)} />) };
}

describe('SettingsVoiceSection', () => {
  it('forwards every voice and device control', async () => {
    const { props, view } = renderSection();
    const rendered = await view;

    expect(rendered.getByText('Voice Control Center')).toBeOnTheScreen();
    expect(rendered.getByText('মহিলা কণ্ঠ · Female')).toBeOnTheScreen();
    expect(rendered.getAllByText('মহিলা কণ্ঠ · Nabanita').length).toBeGreaterThan(0);
    expect(rendered.getAllByText('পুরুষ কণ্ঠ · Pradeep').length).toBeGreaterThan(0);
    expect(rendered.queryByText('ডিফল্ট / Cloud voice')).toBeNull();

    const switches = [
      'Voice Processing Consent',
      'Voice Input',
      'Voice Output',
      'Auto Speak Replies',
      'Auto Submit Voice Input',
      'Hey Badboy Wake Word',
    ];
    for (const label of switches) {
      await fireEvent(rendered.getByLabelText(label), 'valueChange', true);
    }
    expect(props.updateSettings).toHaveBeenCalledTimes(switches.length);

    await fireEvent.changeText(rendered.getByLabelText('ভাষা খুঁজুন'), 'english');
    expect(props.onChangeLanguageSearch).toHaveBeenCalledWith('english');
    await fireEvent.press(rendered.getByText('English (US)'));
    expect(props.updateSettings).toHaveBeenCalledWith({
      voiceLanguage: 'en-US',
      voiceIdentifier: 'voice-1',
      voiceIdentifiersByLanguage: { 'bn-BD': 'voice-1' },
    });

    await fireEvent.press(rendered.getAllByText('মহিলা কণ্ঠ · Nabanita')[0]);
    expect(props.updateSettings).toHaveBeenCalledWith({
      voiceIdentifier: 'edge:bn-BD-NabanitaNeural',
      voiceIdentifiersByLanguage: { 'bn-BD': 'edge:bn-BD-NabanitaNeural' },
    });
    await fireEvent.press(rendered.getAllByLabelText('নমুনা শুনুন: মহিলা কণ্ঠ · Nabanita')[0]);

    await fireEvent.changeText(rendered.getByLabelText('Badboy voice খুঁজুন'), 'aria');
    expect(rendered.getByText('Female · Aria')).toBeOnTheScreen();
    await fireEvent.press(rendered.getByText('Female · Aria'));
    expect(props.updateSettings).toHaveBeenCalledWith({
      voiceLanguage: 'en-US',
      voiceIdentifier: 'edge:en-US-AriaNeural',
      voiceIdentifiersByLanguage: { 'en-US': 'edge:en-US-AriaNeural' },
    });

    await fireEvent.press(rendered.getByText('নমুনা বন্ধ করুন'));

    await fireEvent.press(rendered.getByText('YouTube'));
    await fireEvent.press(rendered.getByText('Telegram'));
    await fireEvent.press(rendered.getByText('Wi-Fi settings'));
    await fireEvent.press(rendered.getByText('App settings'));
    expect(props.onRunDeviceAction).toHaveBeenCalledTimes(4);

    await fireEvent.changeText(rendered.getByPlaceholderText('কাজের নাম / Title'), 'নতুন কাজ');
    await fireEvent.changeText(rendered.getByPlaceholderText('বিস্তারিত (ঐচ্ছিক)'), 'নতুন বিস্তারিত');
    await fireEvent.changeText(rendered.getByPlaceholderText('YYYY-MM-DDTHH:mm (ফোনের local time)'), '2026-12-07T09:00');
    expect(props.onChangeReminderTitle).toHaveBeenCalledWith('নতুন কাজ');
    expect(props.onChangeReminderBody).toHaveBeenCalledWith('নতুন বিস্তারিত');
    expect(props.onChangeReminderAt).toHaveBeenCalledWith('2026-12-07T09:00');

    await fireEvent.press(rendered.getByText('ফোনে Reminder সেট করুন'));
    await fireEvent.press(rendered.getByText('Calendar-এ event draft খুলুন'));
    expect(props.onScheduleReminder).toHaveBeenCalledTimes(1);
    expect(props.onCalendarDraft).toHaveBeenCalledTimes(1);
  });

  it('renders preset groups, disabled reminder and error states', async () => {
    const { view } = renderSection({
      settings: {
        ...settings,
        voiceIdentifier: null,
        languageSearch: '',
      },
      reminderTitle: '',
      reminderBody: '',
      reminderAt: '',
      deviceActionError: 'ডিভাইস কাজ ব্যর্থ',
    });
    const rendered = await view;

    expect(rendered.getByText('মহিলা কণ্ঠ · Female')).toBeOnTheScreen();
    expect(rendered.getByText('পুরুষ কণ্ঠ · Male')).toBeOnTheScreen();
    expect(rendered.getByText('ডিভাইস কাজ ব্যর্থ')).toBeOnTheScreen();
    expect(rendered.getByText('ফোনে Reminder সেট করুন')).toBeOnTheScreen();
  });

  it('explains wake-word Android version support and background restore limits', async () => {
    const { view } = renderSection();
    const rendered = await view;

    expect(rendered.getByText(/সব সমর্থিত Android সংস্করণে অ্যাপ foreground-এ খুললে Hey Badboy আবার চালু হয়/)).toBeOnTheScreen();
    expect(rendered.getByText(/reboot বা background auto-restore OS policy ও ডিভাইসভেদে সীমিত হতে পারে/)).toBeOnTheScreen();
    expect(rendered.getByText(/Android 8 \(API 26\)\+/)).toBeOnTheScreen();
  });

  it('shows Bangla voice status and runs Test Voice without failing silently', async () => {
    const { runVoiceSelfTest } = require('@/lib/assistant/voiceSelfTest');
    const { view } = renderSection();
    const rendered = await view;
    expect(rendered.getByText('বাংলা Badboy voice আছে (mock)।')).toBeOnTheScreen();
    await fireEvent.press(rendered.getByLabelText('Test Voice'));
    expect(runVoiceSelfTest).toHaveBeenCalled();
    expect(runVoiceSelfTest.mock.calls[0][0]).toMatchObject({ pronunciationDictionary: {} });
    expect(rendered.getByText('টেস্ট সফল — কণ্ঠ শোনা গেছে।')).toBeOnTheScreen();
  });

  it('persists recording mode and the pronunciation dictionary JSON', async () => {
    const { speak } = require('@/lib/assistant/voice');
    const { props, view } = renderSection({
      settings: { ...settings, jarvisRecordingMode: false, pronunciationDictionary: {} },
    });
    const rendered = await view;

    await fireEvent(rendered.getByLabelText('Recording / Meeting Mode'), 'valueChange', true);
    expect(props.updateSettings).toHaveBeenCalledWith({ jarvisRecordingMode: true });

    const input = rendered.getByLabelText('Pronunciation dictionary JSON');
    await fireEvent.changeText(input, '{not json');
    props.updateSettings.mockClear();
    await fireEvent.press(rendered.getByLabelText('Save pronunciation dictionary'));
    expect(props.updateSettings).not.toHaveBeenCalled();
    expect(rendered.getByText(/বৈধ JSON/)).toBeOnTheScreen();

    await fireEvent.changeText(input, '{"Badboy":"ব্যাডবয়"}');
    await fireEvent.press(rendered.getByLabelText('Save pronunciation dictionary'));
    expect(props.updateSettings).toHaveBeenCalledWith({
      pronunciationDictionary: { Badboy: 'ব্যাডবয়' },
    });
  });

  it('persists Phase 3 toggles and Jarvis voice-language picker', async () => {
    const { props, view } = renderSection({
      settings: {
        ...settings,
        jarvisBargeIn: true,
        jarvisSpeakAlerts: false,
        jarvisForegroundListening: false,
        jarvisVoiceLanguage: 'auto',
      },
    });
    const rendered = await view;

    await fireEvent(rendered.getByLabelText('Barge-in'), 'valueChange', false);
    expect(props.updateSettings).toHaveBeenCalledWith({ jarvisBargeIn: false });

    await fireEvent(rendered.getByLabelText('Speak alerts aloud'), 'valueChange', true);
    expect(props.updateSettings).toHaveBeenCalledWith({ jarvisSpeakAlerts: true });

    await fireEvent(rendered.getByLabelText('Jarvis listening mode'), 'valueChange', true);
    expect(props.updateSettings).toHaveBeenCalledWith({ jarvisForegroundListening: true });

    await fireEvent.press(rendered.getByLabelText('Jarvis voice language: English'));
    expect(props.updateSettings).toHaveBeenCalledWith({ jarvisVoiceLanguage: 'en' });

    await fireEvent.press(rendered.getByLabelText('Jarvis voice language: हिन्दी'));
    expect(props.updateSettings).toHaveBeenCalledWith({ jarvisVoiceLanguage: 'hi' });

    await fireEvent.press(rendered.getByLabelText('Jarvis voice language: Auto'));
    expect(props.updateSettings).toHaveBeenCalledWith({ jarvisVoiceLanguage: 'auto' });
  });

  it('applies the pronunciation dictionary to voice preview samples', async () => {
    const { speak } = require('@/lib/assistant/voice');
    const { view } = renderSection({
      settings: { ...settings, pronunciationDictionary: { 'Badboy': 'ব্যাডবয়', 'হ্যালো': 'হ্যালৌ' } },
    });
    const rendered = await view;
    await fireEvent.press(rendered.getAllByLabelText('নমুনা শুনুন: মহিলা কণ্ঠ · Nabanita')[0]);
    expect(speak).toHaveBeenCalled();
    const spoken = speak.mock.calls[speak.mock.calls.length - 1][0] as string;
    expect(spoken).toContain('হ্যালৌ');
    expect(spoken).not.toContain('হ্যালো');
  });
});
