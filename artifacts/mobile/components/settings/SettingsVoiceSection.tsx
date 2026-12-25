import { Feather } from '@expo/vector-icons';
import { useState } from 'react';
import { useRouter } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { BADBOY_VOICE_CATALOG, VOICE_LANGUAGES, badboyVoicePresetsForLanguage, rememberVoiceForLanguage, selectVoiceForLanguage, speak, stopSpeaking, type BadboyVoicePreset } from '@/lib/assistant/voice';
import {
  describeBanglaVoiceAvailability,
  runVoiceSelfTest,
  type VoiceSelfTestStatus,
} from '@/lib/assistant/voiceSelfTest';
import { clearOfflineWakeWordUserStop } from '@/lib/assistant/wakeWord';
import type { AssistantSettings } from '@/lib/assistant/types';

import type { SettingsAiColors } from './SettingsAiSection';
import { SettingSwitch } from './SettingSwitch';

type VoiceColors = SettingsAiColors & { accent: string; accentForeground: string; destructive: string; secondaryForeground: string };

export type SettingsVoiceSectionProps = {
  colors: VoiceColors;
  settings: AssistantSettings;
  languageSearch: string;
  reminderTitle: string;
  reminderBody: string;
  reminderAt: string;
  deviceActionBusy: boolean;
  deviceActionError: string | null;
  updateSettings: (update: Partial<AssistantSettings>) => void;
  onChangeLanguageSearch: (value: string) => void;
  onChangeReminderTitle: (value: string) => void;
  onChangeReminderBody: (value: string) => void;
  onChangeReminderAt: (value: string) => void;
  onRunDeviceAction: (action: () => Promise<void>, successMessage: string) => void;
  onScheduleReminder: () => void;
  onCalendarDraft: () => void;
  openAllowedApp: (id: 'youtube' | 'chrome' | 'gmail' | 'maps' | 'whatsapp' | 'telegram') => Promise<void>;
  openDeviceSettings: (id: 'wifi' | 'bluetooth' | 'sound' | 'app' | 'notifications' | 'battery') => Promise<void>;
};

export function SettingsVoiceSection({
  colors, settings, languageSearch, reminderTitle, reminderBody, reminderAt,
  deviceActionBusy, deviceActionError, updateSettings, onChangeLanguageSearch, onChangeReminderTitle,
  onChangeReminderBody, onChangeReminderAt, onRunDeviceAction, onScheduleReminder, onCalendarDraft,
  openAllowedApp, openDeviceSettings,
}: SettingsVoiceSectionProps) {
  const router = useRouter();
  const [voiceSearch, setVoiceSearch] = useState('');
  const [testStatus, setTestStatus] = useState<VoiceSelfTestStatus>('idle');
  const [testMessage, setTestMessage] = useState('');
  const languagePresets = badboyVoicePresetsForLanguage(settings.voiceLanguage);
  const searchedVoices = BADBOY_VOICE_CATALOG.filter((preset) => {
    const query = voiceSearch.trim().toLocaleLowerCase();
    return !query || preset.label.toLocaleLowerCase().includes(query) || preset.edgeVoice.toLocaleLowerCase().includes(query) || preset.language.toLocaleLowerCase().includes(query);
  });
  const selectPreset = (preset: BadboyVoicePreset, switchLanguage: boolean) => {
    if (switchLanguage) {
      updateSettings({
        voiceLanguage: preset.language,
        voiceIdentifier: preset.edgeVoice,
        voiceIdentifiersByLanguage: rememberVoiceForLanguage(settings.voiceIdentifiersByLanguage ?? {}, preset.language, preset.edgeVoice),
      });
      return;
    }
    updateSettings({
      voiceIdentifier: preset.edgeVoice,
      voiceIdentifiersByLanguage: rememberVoiceForLanguage(settings.voiceIdentifiersByLanguage ?? {}, settings.voiceLanguage, preset.edgeVoice),
    });
  };
  const previewPreset = (preset: BadboyVoicePreset) => {
    void speak('Badboy AI ready.', { language: preset.language, voiceIdentifier: preset.edgeVoice }).catch(() => undefined);
  };
  return (
    <>
      <View style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={styles.sectionTitleRow}><Feather name="mic" size={17} color={colors.primary} /><Text style={[styles.sectionTitle, { color: colors.foreground }]}>Voice & Wake Word</Text></View>
        <SettingSwitch colors={colors} title="Voice Processing Consent" subtitle="ভয়েস ফিচার ব্যবহারের অনুমতি। রেকর্ড করা কথা ট্রান্সক্রিপশনের জন্য পাঠানো হতে পারে।" value={settings.voiceProcessingConsent} onValueChange={(voiceProcessingConsent) => updateSettings({ voiceProcessingConsent })} />
        <View style={[styles.rule, { backgroundColor: colors.border }]} />
        <SettingSwitch colors={colors} title="Voice Input" subtitle="মাইক্রোফোন দিয়ে বাংলা/ইংরেজি কথা থেকে লেখা তৈরি।" value={settings.voiceInputEnabled} onValueChange={(voiceInputEnabled) => updateSettings({ voiceInputEnabled })} />
        <SettingSwitch colors={colors} title="Voice Output" subtitle="Badboy-এর উত্তর TTS দিয়ে পড়ে শোনানো এবং Play/Stop বাটন।" value={settings.voiceOutputEnabled} onValueChange={(voiceOutputEnabled) => updateSettings({ voiceOutputEnabled })} />
        <SettingSwitch colors={colors} title="Auto Speak Replies" subtitle="নতুন AI উত্তর এলে নিজে থেকে পড়ে শোনাবে।" value={settings.autoSpeakReplies} onValueChange={(autoSpeakReplies) => updateSettings({ autoSpeakReplies })} />
        <SettingSwitch colors={colors} title="Auto Submit Voice Input" subtitle="Hey Badboy wake-word turns auto-send করবে; ম্যানুয়াল mic-এ টেক্সট draft-এ থাকবে।" value={settings.autoSubmitVoice} onValueChange={(autoSubmitVoice) => updateSettings({ autoSubmitVoice })} />
        <SettingSwitch colors={colors} title="Hey Badboy Wake Word" subtitle="সম্মতি ও microphone permission থাকলে Android-এ offline Hey Badboy শুনবে।" value={settings.wakeWordEnabled} onValueChange={(wakeWordEnabled) => {
          if (!wakeWordEnabled) {
            updateSettings({ wakeWordEnabled: false });
            return;
          }
          // notification Mic Exit latch; clear it BEFORE flipping the
          // setting so the chat screen's first-mount check cannot race it
          // and immediately re-disable wake word.
          void clearOfflineWakeWordUserStop().catch(() => false).finally(() => updateSettings({ wakeWordEnabled: true }));
        }} />
        <View style={[styles.rule, { backgroundColor: colors.border }]} />
        <Text style={[styles.label, { color: colors.foreground, marginBottom: 8 }]}>ভাষা নির্বাচন · Language</Text>
        <TextInput value={languageSearch} onChangeText={onChangeLanguageSearch} placeholder="ভাষা খুঁজুন / Search language..." placeholderTextColor={colors.mutedForeground} style={[styles.input, { color: colors.foreground, borderColor: colors.input }]} accessibilityLabel="ভাষা খুঁজুন" />
        <ScrollView nestedScrollEnabled style={[styles.languageList, { borderColor: colors.border }]} contentContainerStyle={styles.listContent}>
          {VOICE_LANGUAGES.filter((item) => !languageSearch.trim() || item.label.toLocaleLowerCase().includes(languageSearch.trim().toLocaleLowerCase()) || item.code.toLocaleLowerCase().includes(languageSearch.trim().toLocaleLowerCase())).map((item) => {
            const selected = settings.voiceLanguage === item.code;
            return <Pressable key={item.code} onPress={() => { const selection = selectVoiceForLanguage(settings.voiceIdentifiersByLanguage ?? {}, settings.voiceLanguage, settings.voiceIdentifier ?? null, item.code); updateSettings({ voiceLanguage: item.code, voiceIdentifier: selection.voiceIdentifier, voiceIdentifiersByLanguage: selection.preferences }); onChangeLanguageSearch(''); }} accessibilityRole="button" accessibilityState={{ selected }} style={[styles.languageRow, { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.secondary : colors.background }]}><View style={{ flex: 1 }}><Text style={{ color: colors.foreground, fontSize: 13, fontWeight: selected ? '800' : '500' }}>{item.label}</Text><Text style={{ color: colors.mutedForeground, fontSize: 10 }}>{item.code}</Text></View>{selected ? <Feather name="check-circle" size={16} color={colors.primary} /> : null}</Pressable>;
          })}
        </ScrollView>
        <View style={[styles.rule, { backgroundColor: colors.border }]} />
        <Text style={[styles.label, { color: colors.foreground, marginBottom: 4 }]}>পছন্দের কণ্ঠস্বর · Badboy Voice</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="নতুন Voice UI খুলুন"
          onPress={() => router.push('/voice')}
          style={[styles.secondaryButton, { backgroundColor: colors.primary, marginBottom: 8 }]}
        >
          <Feather name="radio" size={14} color={colors.primaryForeground} />
          <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>নতুন Voice UI · Orb + Wave</Text>
        </Pressable>
        <Text style={[styles.smallNote, { color: colors.mutedForeground, marginBottom: 8 }]}>Badboy-এর নিজস্ব standard cloud voice। প্রথমবার play করলে voice download হয়ে যাবে (ইন্টারনেট লাগবে)। ভাষা বদলালে সেই ভাষার voice-ই ব্যবহার হবে।</Text>
        {([['মহিলা কণ্ঠ · Female', languagePresets.female], ['পুরুষ কণ্ঠ · Male', languagePresets.male]] as const).map(([groupLabel, presets]) => (
          <View key={groupLabel}>
            <Text style={[styles.smallNote, { color: colors.mutedForeground, marginTop: 6, marginBottom: 4 }]}>{groupLabel}</Text>
            {presets.map((preset) => {
              const selected = settings.voiceIdentifier === preset.edgeVoice;
              return (
                <Pressable key={preset.id} onPress={() => selectPreset(preset, true)} accessibilityRole="button" accessibilityState={{ selected }} style={[styles.voiceRow, { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.secondary : colors.background, marginBottom: 6 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: selected ? '800' : '500' }}>{preset.label}</Text>
                    <Text style={{ color: colors.mutedForeground, fontSize: 10 }}>{preset.edgeVoice}</Text>
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel={`নমুনা শুনুন: ${preset.label}`} onPress={() => previewPreset(preset)} style={styles.sampleButton}><Feather name="play" size={14} color={colors.primaryForeground} /></Pressable>
                </Pressable>
              );
            })}
          </View>
        ))}
        <TextInput value={voiceSearch} onChangeText={setVoiceSearch} placeholder="Voice খুঁজুন / Download করুন..." placeholderTextColor={colors.mutedForeground} style={[styles.input, { color: colors.foreground, borderColor: colors.input, marginTop: 8 }]} accessibilityLabel="Voice খুঁজুন" />
        <ScrollView nestedScrollEnabled style={[styles.voiceList, { borderColor: colors.border }]} contentContainerStyle={styles.listContent}>
          {searchedVoices.map((preset) => {
            const selected = settings.voiceIdentifier === preset.edgeVoice;
            return <View key={preset.id} style={[styles.voiceRow, { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.secondary : colors.background }]}><Pressable onPress={() => selectPreset(preset, false)} style={{ flex: 1 }} accessibilityRole="button" accessibilityState={{ selected }}><Text style={{ color: colors.foreground, fontSize: 13, fontWeight: selected ? '800' : '500' }}>{preset.label}</Text><Text style={{ color: colors.mutedForeground, fontSize: 10 }}>{preset.language} · {preset.edgeVoice}</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel={`নমুনা শুনুন: ${preset.label}`} onPress={() => previewPreset(preset)} style={styles.sampleButton}><Feather name="play" size={14} color={colors.primaryForeground} /></Pressable></View>;
          })}
          {searchedVoices.length === 0 ? <Text style={{ color: colors.mutedForeground, fontSize: 12, padding: 10 }}>কোনো voice পাওয়া যায়নি। অন্য নামে search করে দেখো।</Text> : null}
        </ScrollView>
        <Pressable onPress={() => stopSpeaking()} style={[styles.secondaryButton, { backgroundColor: colors.secondary }]}><Feather name="square" size={13} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>নমুনা বন্ধ করুন</Text></Pressable>
        <View style={[styles.wakeCard, { backgroundColor: colors.accent }]}><Feather name="shield" size={16} color={colors.accentForeground} /><Text style={[styles.wakeText, { color: colors.accentForeground }]}>Offline wake model বর্তমানে “Hey Badboy” phrase শনাক্ত করে; “Oi/ওহে” background wake phrase হিসেবে এখনো model-এ নেই। চালাতে Voice Consent, microphone permission এবং Android 8 (API 26)+ native build দরকার। সব সমর্থিত Android সংস্করণে অ্যাপ foreground-এ খুললে Hey Badboy আবার চালু হয়; reboot বা background auto-restore OS policy ও ডিভাইসভেদে সীমিত হতে পারে, আর battery policy বা process kill হলে listener থেমে যেতে পারে। বাস্তব ফোনে পরীক্ষা প্রয়োজন।</Text></View>
        <Text style={[styles.smallNote, { color: colors.mutedForeground, marginTop: 4 }]}>{describeBanglaVoiceAvailability(settings.voiceLanguage)}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Test Voice"
          disabled={testStatus === 'running'}
          onPress={() => {
            runVoiceSelfTest({
              voiceLanguage: settings.voiceLanguage,
              voiceIdentifier: settings.voiceIdentifier,
              voiceOutputEnabled: settings.voiceOutputEnabled,
            }).then((result) => {
              setTestStatus(result.status);
              setTestMessage(result.message);
            }).catch(() => {
              setTestStatus('failed');
              setTestMessage('Voice test ব্যর্থ হয়েছে।');
            });
          }}
          style={[styles.secondaryButton, { backgroundColor: colors.primary, opacity: testStatus === 'running' ? 0.6 : 1 }]}
        >
          {testStatus === 'running' ? <ActivityIndicator color={colors.primaryForeground} /> : <Feather name="volume-2" size={14} color={colors.primaryForeground} />}
          <Text style={{ color: colors.primaryForeground, fontWeight: '700' }}>{testStatus === 'running' ? 'টেস্ট চলছে…' : 'Test Voice'}</Text>
        </Pressable>
        {testMessage ? (
          <Text
            style={[
              styles.smallNote,
              { color: testStatus === 'passed' ? colors.primary : colors.destructive },
            ]}
          >
            {testMessage}
          </Text>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Battery Unrestricted করুন" onPress={() => onRunDeviceAction(() => openDeviceSettings('battery'), 'Battery settings খোলা হয়েছে। Badboy-এর জন্য Unrestricted সিলেক্ট করুন।')} style={[styles.secondaryButton, { backgroundColor: colors.secondary }]}><Feather name="battery" size={15} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Battery Unrestricted করুন</Text></Pressable>
        <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>Wake word background-এ নির্ভরযোগ্যভাবে চলার জন্য Battery Unrestricted দরকার হতে পারে।</Text>
      </View>

      <View style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={styles.sectionTitleRow}><Feather name="smartphone" size={17} color={colors.primary} /><Text style={[styles.sectionTitle, { color: colors.foreground }]}>Device Actions</Text></View>
        <Text style={[styles.body, { color: colors.mutedForeground }]}>অনুমোদিত অ্যাপ খোলা, Wi-Fi/Bluetooth settings-এ যাওয়া, reminder/calendar draft।</Text>
        <View style={styles.buttonWrap}>{([['youtube', 'YouTube'], ['chrome', 'Chrome'], ['gmail', 'Gmail'], ['maps', 'Maps'], ['whatsapp', 'WhatsApp'], ['telegram', 'Telegram']] as const).map(([id, label]) => (
          <Pressable key={id} disabled={deviceActionBusy} onPress={() => onRunDeviceAction(() => openAllowedApp(id), `${label} খোলা হয়েছে।`)} style={[styles.secondaryButton, { backgroundColor: colors.secondary, opacity: deviceActionBusy ? 0.5 : 1, marginTop: 0 }]}><Text style={{ color: colors.secondaryForeground, fontWeight: '700', fontSize: 12 }}>{label}</Text></Pressable>
        ))}</View>
        <View style={styles.buttonWrap}>{([['wifi', 'Wi-Fi settings'], ['bluetooth', 'Bluetooth'], ['sound', 'Sound'], ['app', 'App settings'], ['notifications', 'Notifications']] as const).map(([id, label]) => (
          <Pressable key={id} disabled={deviceActionBusy} onPress={() => onRunDeviceAction(() => openDeviceSettings(id), `${label} খোলা হয়েছে।`)} style={[styles.secondaryButton, { backgroundColor: colors.secondary, opacity: deviceActionBusy ? 0.5 : 1, marginTop: 0 }]}><Text style={{ color: colors.secondaryForeground, fontWeight: '700', fontSize: 12 }}>{label}</Text></Pressable>
        ))}</View>
        <View style={[styles.rule, { backgroundColor: colors.border }]} />
        <Text style={[styles.label, { color: colors.foreground }]}>Reminder / Calendar event</Text>
        <TextInput value={reminderTitle} onChangeText={onChangeReminderTitle} maxLength={80} placeholder="কাজের নাম / Title" placeholderTextColor={colors.mutedForeground} style={[styles.input, { color: colors.foreground, borderColor: colors.input }]} />
        <TextInput value={reminderBody} onChangeText={onChangeReminderBody} maxLength={240} placeholder="বিস্তারিত (ঐচ্ছিক)" placeholderTextColor={colors.mutedForeground} style={[styles.input, { color: colors.foreground, borderColor: colors.input }]} />
        <TextInput value={reminderAt} onChangeText={onChangeReminderAt} autoCapitalize="none" placeholder="YYYY-MM-DDTHH:mm" placeholderTextColor={colors.mutedForeground} style={[styles.input, { color: colors.foreground, borderColor: colors.input }]} />
        <Pressable onPress={onScheduleReminder} disabled={!reminderTitle.trim() || !reminderAt.trim() || deviceActionBusy} style={[styles.secondaryButton, { backgroundColor: colors.secondary, opacity: (!reminderTitle.trim() || !reminderAt.trim() || deviceActionBusy) ? 0.5 : 1 }]}><Feather name="bell" size={15} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Reminder সেট করুন</Text></Pressable>
        <Pressable onPress={onCalendarDraft} disabled={!reminderTitle.trim() || deviceActionBusy} style={[styles.secondaryButton, { backgroundColor: colors.secondary, opacity: (!reminderTitle.trim() || deviceActionBusy) ? 0.5 : 1 }]}><Feather name="calendar" size={15} color={colors.secondaryForeground} /><Text style={{ color: colors.secondaryForeground, fontWeight: '700' }}>Calendar-এ event draft খুলুন</Text></Pressable>
        <Text style={[styles.smallNote, { color: colors.mutedForeground }]}>Android-এর battery saver reminder notification দেরি করাতে পারে। Calendar draft ফোনের Calendar app-এ খুলবে; সংরক্ষণ করতে সেখানে Save চাপতে হবে।</Text>
        {deviceActionError ? <Text style={[styles.smallNote, { color: colors.destructive }]}>{deviceActionError}</Text> : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  section: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  sectionTitle: { fontSize: 14, fontWeight: '700' },
  rule: { height: 1, marginVertical: 12 },
  label: { fontSize: 13, fontWeight: '700' },
  body: { fontSize: 12, lineHeight: 18 },
  smallNote: { fontSize: 11, lineHeight: 16, marginTop: 8 },
  input: { borderWidth: 1, borderRadius: 13, paddingHorizontal: 12, paddingVertical: 11, marginTop: 4, fontSize: 14 },
  languageList: { maxHeight: 220, borderWidth: 1, borderRadius: 12 },
  voiceList: { maxHeight: 190, borderWidth: 1, borderRadius: 12 },
  listContent: { padding: 6, gap: 5 },
  languageRow: { minHeight: 42, borderRadius: 9, borderWidth: 1, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  voiceRow: { minHeight: 48, borderRadius: 9, borderWidth: 1, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  sampleButton: { paddingHorizontal: 9, paddingVertical: 7, borderRadius: 8, backgroundColor: '#00d9ff' },
  secondaryButton: { minHeight: 43, borderRadius: 13, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 8 },
  primaryButton: { minHeight: 46, borderRadius: 13, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 8 },
  buttonWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  wakeCard: { borderRadius: 12, padding: 12, flexDirection: 'row', gap: 10, marginTop: 10 },
  wakeText: { flex: 1, fontSize: 11, lineHeight: 16 },
});
