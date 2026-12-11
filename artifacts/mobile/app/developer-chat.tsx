import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatMessageItem } from '@/components/chat/ChatMessageItem';
import { TerminalEngineCard, type TerminalEngineUiState } from '@/components/chat/TerminalEngineCard';
import { SettingSwitch } from '@/components/settings/SettingSwitch';
import { useAssistant } from '@/context/AssistantContext';
import { useColors } from '@/hooks/useColors';
import { streamAgenticReply, searchAgentMemory } from '@/lib/assistant/api';
import { listDeveloperProjects } from '@/lib/assistant/developerData';
import {
  createDeveloperThread,
  deleteDeveloperThread,
  loadDeveloperThreads,
  saveDeveloperThread,
  type DeveloperThread,
} from '@/lib/assistant/developerChatStorage';
import { buildDeveloperMemoryContext } from '@/lib/assistant/developerMemoryContext';
import { getDeveloperModeSkillContext } from '@/lib/assistant/developerModeSkill';
import {
  getTerminalEngineStatus,
  getTerminalTotalRamBytes,
  isTerminalNodeAvailable,
  openTerminalBatteryOptimizationSettings,
  startTerminalEngine,
  stopTerminalEngine,
  subscribeToTerminalLogs,
} from '@/lib/assistant/terminalEngine';
import { startDefaultTerminalJobPolling } from '@/lib/assistant/terminalJobPoller';
import { evaluateTerminalCapability, type TerminalCapability } from '@/lib/assistant/terminalEnginePolicy';
import { appendTerminalLog, type TerminalLogEntry } from '@/lib/assistant/terminalLog';
import type { ChatMessage } from '@/lib/assistant/types';

let messageCounter = 0;
function createMessageId(prefix: string): string {
  messageCounter += 1;
  return `${prefix}-${Date.now()}-${messageCounter}-${Math.random().toString(36).slice(2, 9)}`;
}

async function computeCapability(): Promise<TerminalCapability> {
  let osVersion: string | null = null;
  let totalRamBytes: number | null = getTerminalTotalRamBytes();
  try {
    const Device = require('expo-device');
    if (typeof Device?.osVersion === 'string') osVersion = Device.osVersion;
    if (totalRamBytes === null && typeof Device?.getTotalMemoryAsync === 'function') {
      const value = await Device.getTotalMemoryAsync();
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) totalRamBytes = value;
    }
  } catch {
    // expo-device is optional here; the native capability check still applies.
  }
  return evaluateTerminalCapability({
    platformOS: Platform.OS,
    apiLevel: Platform.OS === 'android' && typeof Platform.Version === 'number' ? Platform.Version : null,
    osVersion,
    totalRamBytes,
    nativeAvailable: isTerminalNodeAvailable(),
  });
}

export default function DeveloperChatScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const palette = useColors();
  const { settings, updateSettings, setExpertReviewDraft } = useAssistant();

  const colors = useMemo(
    () => ({
      primary: palette.primary,
      primaryForeground: palette.primaryForeground,
      background: palette.background,
      card: palette.card,
      border: palette.border,
      foreground: palette.foreground,
      mutedForeground: palette.mutedForeground,
      secondary: palette.secondary,
      destructive: palette.destructive,
      input: palette.input,
    }),
    [palette],
  );

  const [threads, setThreads] = useState<DeveloperThread[]>([]);
  const [activeThread, setActiveThread] = useState<DeveloperThread | null>(null);
  const [showStory, setShowStory] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capability, setCapability] = useState<TerminalCapability | null>(null);
  const [engineState, setEngineState] = useState<TerminalEngineUiState>('idle');
  const [engineError, setEngineError] = useState<string | null>(null);
  const [logs, setLogs] = useState<TerminalLogEntry[]>([]);
  const [logsOpen, setLogsOpen] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    let mounted = true;
    loadDeveloperThreads()
      .then((loaded) => {
        if (!mounted) return;
        setThreads(loaded);
        setActiveThread(loaded[0] ?? null);
      })
      .catch(() => undefined);
    computeCapability()
      .then((value) => { if (mounted) setCapability(value); })
      .catch(() => undefined);
    getTerminalEngineStatus()
      .then((status) => { if (mounted && status.terminalRunning) setEngineState('running'); })
      .catch(() => undefined);
    const subscription = subscribeToTerminalLogs((text) => {
      if (mounted) setLogs((current) => appendTerminalLog(current, text));
    });
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (engineState !== 'running') return undefined;
    const polling = startDefaultTerminalJobPolling((message) => {
      setLogs((current) => appendTerminalLog(current, message));
    });
    return () => polling.stop();
  }, [engineState]);

  const persistThread = useCallback(async (thread: DeveloperThread) => {
    const saved = await saveDeveloperThread(thread);
    setActiveThread(saved);
    setThreads((current) => [
      saved,
      ...current.filter((item) => item.id !== saved.id),
    ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
    return saved;
  }, []);

  const handleNewChat = useCallback(async () => {
    const thread = await createDeveloperThread();
    setActiveThread(thread);
    setThreads((current) => [thread, ...current.filter((item) => item.id !== thread.id)]);
    setShowStory(false);
    setDraft('');
    setError(null);
  }, []);

  const handleDeleteThread = useCallback((thread: DeveloperThread) => {
    Alert.alert('ডেভেলপার চ্যাট মুছুন', 'এই ডেভেলপার চ্যাটটি স্থায়ীভাবে মুছে ফেলতে চান?', [
      { text: 'বাতিল', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void deleteDeveloperThread(thread.id)
            .then(() => {
              setThreads((current) => current.filter((item) => item.id !== thread.id));
              if (activeThread?.id === thread.id) setActiveThread(null);
            })
            .catch(() => setError('চ্যাটটি মোছা যায়নি।'));
        },
      },
    ]);
  }, [activeThread]);

  const handleEnableEngine = useCallback(async () => {
    setEngineState('starting');
    setEngineError(null);
    setLogs((current) => appendTerminalLog(current, 'Engine চালু করা হচ্ছে...'));
    try {
      await startTerminalEngine();
      setEngineState('running');
      setLogs((current) => appendTerminalLog(current, 'Engine রেডি'));
    } catch (cause) {
      setEngineState('error');
      setEngineError(cause instanceof Error ? cause.message : 'Engine চালু করা যায়নি।');
    }
  }, []);

  const handleDisableEngine = useCallback(async () => {
    setEngineState('stopping');
    try {
      await stopTerminalEngine();
      setEngineState('idle');
      setLogsOpen(false);
      setLogs((current) => appendTerminalLog(current, 'Engine বন্ধ করা হয়েছে'));
    } catch (cause) {
      setEngineState('error');
      setEngineError(cause instanceof Error ? cause.message : 'Engine বন্ধ করা যায়নি।');
    }
  }, []);

  const handleSend = useCallback(async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setDraft('');

    const baseThread = activeThread ?? await createDeveloperThread();
    const userMessage: ChatMessage = {
      id: createMessageId('dev-user'),
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    let answer: ChatMessage = {
      id: createMessageId('dev-assistant'),
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
    };
    let working: DeveloperThread = {
      ...baseThread,
      messages: [...baseThread.messages, userMessage, answer],
      updatedAt: new Date().toISOString(),
    };
    setActiveThread(working);

    try {
      const memoryContext = await buildDeveloperMemoryContext(
        settings.developerMode,
        text,
        listDeveloperProjects,
        searchAgentMemory,
      );
      const skillContext = settings.developerMode ? getDeveloperModeSkillContext() : '';
      const history = baseThread.messages.slice(-6).map(({ role, content }) => ({
        role,
        content: content.slice(0, 2000),
      }));
      await streamAgenticReply(
        text,
        settings,
        history,
        (chunk) => {
          answer = { ...answer, content: answer.content + chunk };
          working = {
            ...working,
            messages: working.messages.map((message) => (message.id === answer.id ? answer : message)),
          };
          setActiveThread(working);
        },
        memoryContext,
        skillContext,
        [],
        [],
      );
      working = { ...working, updatedAt: new Date().toISOString() };
      await persistThread(working);
    } catch (cause) {
      working = { ...working, messages: working.messages.filter((message) => message.id !== answer.id) };
      setActiveThread(working);
      await persistThread(working).catch(() => undefined);
      setError(cause instanceof Error ? cause.message : 'উত্তর পাওয়া যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setBusy(false);
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    }
  }, [activeThread, busy, draft, persistThread, settings]);

  const fallbackCapability: TerminalCapability = capability ?? {
    supported: false,
    statusLabel: 'আনসাপোর্টেড',
    reasons: ['ডিভাইসের তথ্য যাচাই করা হচ্ছে...'],
    osLabel: '...',
    ramLabel: '...',
  };

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: colors.background }]}
      behavior="padding"
    >
      <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border, paddingTop: Math.max(insets.top, 8) + 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="পেছনে যান"
          onPress={() => (router.canGoBack() ? router.back() : router.push('/(tabs)' as never))}
          style={[styles.iconButton, { backgroundColor: colors.secondary }]}
        >
          <Feather name="arrow-left" size={19} color={colors.foreground} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: colors.foreground }]}>Developer Chat</Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
            {settings.developerMode ? 'Developer Mode চালু' : 'Developer Mode বন্ধ'}
          </Text>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 12) + 12 }]}
      >
        <SettingSwitch
          colors={colors}
          title="Developer Mode"
          subtitle="ফোন থেকেই project, code review, QA ও integrations পরিচালনা করুন।"
          value={settings.developerMode}
          onValueChange={(value) => updateSettings({ developerMode: value })}
        />

        <TerminalEngineCard
          colors={colors}
          capability={fallbackCapability}
          engineState={engineState}
          errorMessage={engineError}
          logs={logs}
          logsOpen={logsOpen}
          onEnable={() => void handleEnableEngine()}
          onDisable={() => void handleDisableEngine()}
          onToggleLogs={() => setLogsOpen((open) => !open)}
          onOpenBatterySettings={() => void openTerminalBatteryOptimizationSettings()}
        />

        <View style={styles.actionRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="নতুন চ্যাট D"
            onPress={() => void handleNewChat()}
            style={[styles.actionButton, { backgroundColor: colors.primary }]}
          >
            <Feather name="plus" size={16} color={colors.primaryForeground} />
            <Text style={{ color: colors.primaryForeground, fontWeight: '700', fontSize: 13 }}>নতুন চ্যাট D</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="চ্যাট স্টোরি D"
            onPress={() => setShowStory(true)}
            style={[styles.actionButton, { backgroundColor: colors.secondary, borderWidth: 1, borderColor: colors.border }]}
          >
            <Feather name="clock" size={16} color={colors.foreground} />
            <Text style={{ color: colors.foreground, fontWeight: '700', fontSize: 13 }}>চ্যাট স্টোরি D</Text>
          </Pressable>
        </View>

        {showStory ? (
          <View style={styles.storyBox}>
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>চ্যাট স্টোরি D</Text>
            {threads.length === 0 ? (
              <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                এখনো কোনো ডেভেলপার চ্যাট নেই।
              </Text>
            ) : (
              threads.map((thread) => (
                <View
                  key={thread.id}
                  style={[styles.storyItem, { borderBottomColor: colors.border, backgroundColor: activeThread?.id === thread.id ? colors.secondary : 'transparent' }]}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`খুলুন: ${thread.title}`}
                    style={{ flex: 1 }}
                    onPress={() => {
                      setActiveThread(thread);
                      setShowStory(false);
                    }}
                  >
                    <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13, fontWeight: '600' }}>
                      {thread.title}
                    </Text>
                    <Text style={{ color: colors.mutedForeground, fontSize: 11, marginTop: 3 }}>
                      {new Date(thread.updatedAt).toLocaleString()} · {thread.messages.length} বার্তা
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`মুছুন: ${thread.title}`}
                    onPress={() => handleDeleteThread(thread)}
                    style={styles.deleteButton}
                  >
                    <Feather name="trash-2" size={16} color={colors.destructive} />
                  </Pressable>
                </View>
              ))
            )}
          </View>
        ) : null}

        {activeThread ? (
          activeThread.messages.map((item) => (
            <ChatMessageItem
              key={item.id}
              item={item}
              colors={colors}
              busy={busy}
              voiceOutputEnabled={false}
              speakingMessageId={null}
              onOpenYouTube={() => undefined}
              onPlayMessage={() => undefined}
              onShareMessage={(message) => {
                void Share.share({ message: message.content }).catch(() => undefined);
              }}
              onExpertReview={(content) => {
                setExpertReviewDraft(content);
                router.push('/(tabs)/settings?section=developer' as never);
              }}
              onRegenerate={() => undefined}
            />
          ))
        ) : (
          <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
            এখনো কোনো ডেভেলপার চ্যাট নেই। "নতুন চ্যাট D" চেপে শুরু করুন।
          </Text>
        )}

        {error ? <Text style={{ color: colors.destructive, fontSize: 13 }}>{error}</Text> : null}
      </ScrollView>

      <View style={[styles.composer, { backgroundColor: colors.card, borderTopColor: colors.border, paddingBottom: Math.max(insets.bottom, 10) }]}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="ডেভেলপার বার্তা লিখুন..."
          placeholderTextColor={colors.mutedForeground}
          multiline
          editable={!busy}
          style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="বার্তা পাঠান"
          disabled={busy || !draft.trim()}
          onPress={() => void handleSend()}
          style={[styles.sendButton, { backgroundColor: colors.primary, opacity: busy || !draft.trim() ? 0.5 : 1 }]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={colors.primaryForeground} />
          ) : (
            <Feather name="send" size={17} color={colors.primaryForeground} />
          )}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 14, paddingBottom: 12, borderBottomWidth: 1,
  },
  headerTitle: { fontSize: 17, fontWeight: '700' },
  iconButton: { width: 38, height: 38, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: 16, paddingTop: 14, gap: 14 },
  actionRow: { flexDirection: 'row', gap: 10 },
  actionButton: {
    flex: 1, minHeight: 46, borderRadius: 13, paddingHorizontal: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  storyBox: { gap: 4 },
  sectionTitle: { fontSize: 14, fontWeight: '700', marginBottom: 6 },
  storyItem: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 11, paddingHorizontal: 10, borderBottomWidth: 1, borderRadius: 8,
  },
  deleteButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  emptyText: { fontSize: 13, lineHeight: 20, textAlign: 'center', paddingVertical: 18 },
  composer: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 10,
    paddingHorizontal: 14, paddingTop: 10, borderTopWidth: 1,
  },
  input: {
    flex: 1, minHeight: 46, maxHeight: 110, borderWidth: 1,
    borderRadius: 14, paddingHorizontal: 13, paddingVertical: 11, fontSize: 14,
  },
  sendButton: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
