import { Feather } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatComposer } from '@/components/chat/ChatComposer';
import { ChatMessageItem } from '@/components/chat/ChatMessageItem';
import { TerminalEngineCard, type TerminalEngineUiState } from '@/components/chat/TerminalEngineCard';
import { SettingSwitch } from '@/components/settings/SettingSwitch';
import { useAssistant } from '@/context/AssistantContext';
import { useColors } from '@/hooks/useColors';
import {
  deleteAttachment,
  streamAgenticReply,
  searchAgentMemory,
  uploadAgentAttachment,
  type AgenticAttachmentInput,
} from '@/lib/assistant/api';
import { getResponsiveScale, shouldUseCompactLayout } from '@/lib/assistant/responsiveLayout';
import { dictateOnce, getVoiceErrorMessage, speak, stopSpeaking } from '@/lib/assistant/voice';
import { applyPronunciationDictionary, resolveJarvisVoiceLocale } from '@/lib/assistant/jarvisVoicePhase3';
import { jarvisClient, jarvisFallsBackToChat } from '@/lib/assistant/jarvisMode';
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
  subscribeToTerminalStatus,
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
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const compactLayout = shouldUseCompactLayout(windowWidth, fontScale);
  const responsiveScale = getResponsiveScale(windowWidth);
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
  // True only while the native terminal engine is actually running. Kept in
  // sync with the native onTerminalStatus event so the job poller can stop
  // claiming work the moment the terminal stops (notification Exit, stop
  // button, or crash).
  const [terminalRunning, setTerminalRunning] = useState(false);
  const [logs, setLogs] = useState<TerminalLogEntry[]>([]);
  const [logsOpen, setLogsOpen] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<AgenticAttachmentInput[]>([]);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  // Only the playback that owns the active speaking state may clear it.
  const speakingOwnerRef = useRef<string | null>(null);
  // Set once any live onTerminalStatus event arrives. The initial status
  // fetch below is a snapshot taken at mount; if a live event (for example a
  // notification Exit) lands before that snapshot resolves, applying the
  // stale snapshot afterwards would resurrect a stopped terminal and make
  // the poller claim jobs the stopped server can never run.
  const terminalStatusEventSeenRef = useRef(false);
  const stopDictationRef = useRef<(() => void) | null>(null);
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
      .then((status) => {
        if (!mounted) return;
        // A live status event that arrived after mount is newer than this
        // snapshot; never let the snapshot overwrite it.
        if (terminalStatusEventSeenRef.current) return;
        setTerminalRunning(!!status.terminalRunning);
        if (status.terminalRunning) setEngineState('running');
      })
      .catch(() => undefined);
    const logSubscription = subscribeToTerminalLogs((text) => {
      if (mounted) setLogs((current) => appendTerminalLog(current, text));
    });
    const statusSubscription = subscribeToTerminalStatus((status) => {
      if (!mounted) return;
      terminalStatusEventSeenRef.current = true;
      setTerminalRunning(!!status.terminalRunning);
      if (status.terminalRunning) setEngineState('running');
      // Functional update: this subscription is registered once, so reading
      // `engineState` here would see the stale initial value and never clear.
      else setEngineState((current) => (current === 'running' ? 'idle' : current));
    });
    return () => {
      mounted = false;
      logSubscription.remove();
      statusSubscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!terminalRunning) return undefined;
    // Never claim a new job while the native terminal engine is stopped: a
    // claimed job on a stopped engine can never run and would be marked
    // failed forever. An in-flight claim is still allowed to post its result.
    const polling = startDefaultTerminalJobPolling(
      (message) => setLogs((current) => appendTerminalLog(current, message)),
      () => terminalRunning,
    );
    return () => polling.stop();
  }, [terminalRunning]);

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
    setPendingAttachments([]);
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

  useEffect(() => () => {
    stopDictationRef.current?.();
    speakingOwnerRef.current = null;
    stopSpeaking();
  }, []);

  // Shared reply delivery for send and regenerate: streams into the
  // placeholder assistant message already appended to `working`.
  const deliverReply = useCallback(async (
    workingThread: DeveloperThread,
    historySource: DeveloperThread['messages'],
    text: string,
    attachmentsToSend: AgenticAttachmentInput[],
  ) => {
    let working = workingThread;
    const answerId = working.messages[working.messages.length - 1]?.id;
    try {
      const memoryContext = await buildDeveloperMemoryContext(
        settings.developerMode,
        text,
        listDeveloperProjects,
        searchAgentMemory,
      );
      const skillContext = settings.developerMode ? getDeveloperModeSkillContext() : '';
      const history = historySource.slice(-6).map(({ role, content }) => ({
        role,
        content: content.slice(0, 2000),
      }));
      // Forward the saved GitHub PAT per-request (never stored server-side)
      // so the Worker's github_* tools can authenticate in Developer Mode.
      // A stored OAuth connection, when present, takes precedence server-side.
      let githubToken: string | null = null;
      if (settings.developerMode) {
        try {
          const developerModule = await import('@/lib/assistant/developer');
          githubToken = await developerModule.getGitHubToken().catch(() => null);
        } catch {
          githubToken = null;
        }
      }
      await streamAgenticReply(
        text,
        settings,
        history,
        (chunk) => {
          working = {
            ...working,
            messages: working.messages.map((message) => (
              message.id === answerId ? { ...message, content: message.content + chunk } : message
            )),
          };
          setActiveThread(working);
          requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
        },
        memoryContext,
        skillContext,
        [],
        attachmentsToSend,
        undefined,
        undefined,
        githubToken,
      );
      working = { ...working, updatedAt: new Date().toISOString() };
      await persistThread(working);
      return true;
    } catch (cause) {
      working = { ...working, messages: working.messages.filter((message) => message.id !== answerId) };
      setActiveThread(working);
      await persistThread(working).catch(() => undefined);
      setError(cause instanceof Error ? cause.message : 'উত্তর পাওয়া যায়নি। আবার চেষ্টা করুন।');
      return false;
    } finally {
      setBusy(false);
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    }
  }, [persistThread, settings]);

  const handleSend = useCallback(async () => {
    const text = draft.trim();
    if ((!text && pendingAttachments.length === 0) || busy || attachmentBusy) return;
    const attachmentsToSend = pendingAttachments;
    setBusy(true);
    setError(null);
    setDraft('');
    setPendingAttachments([]);

    const baseThread = activeThread ?? await createDeveloperThread();
    const userMessage: ChatMessage = {
      id: createMessageId('dev-user'),
      role: 'user',
      content: text || 'এই সংযুক্তিগুলো বিশ্লেষণ করো।',
      createdAt: new Date().toISOString(),
      ...(attachmentsToSend.length ? { attachments: attachmentsToSend.map((item) => item.reference) } : {}),
    };
    const answer: ChatMessage = {
      id: createMessageId('dev-assistant'),
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
    };
    const working: DeveloperThread = {
      ...baseThread,
      messages: [...baseThread.messages, userMessage, answer],
      updatedAt: new Date().toISOString(),
    };
    setActiveThread(working);
    // Phase 3 router unification (same rule as main chat): typed text and
    // voice transcripts (voice only fills the draft, then this same send)
    // try the Jarvis answer router first; `no_route`/failure falls through
    // to the existing Developer pipeline. Approval-gated skills only ever
    // surface their `needs_approval` reply here — no auto-approval.
    if (!attachmentsToSend.length && text) {
      try {
        const routed = await jarvisClient.ask(text);
        if (!jarvisFallsBackToChat(routed.status)) {
          const routedThread: DeveloperThread = {
            ...working,
            messages: working.messages.map((message) => (
              message.id === answer.id
                ? { ...message, content: routed.reply || 'Jarvis কোনো উত্তর দিতে পারেনি।' }
                : message
            )),
            updatedAt: new Date().toISOString(),
          };
          setActiveThread(routedThread);
          setBusy(false);
          return;
        }
      } catch {
        // Router unavailable: existing Developer pipeline below is the fallback.
      }
    }
    const delivered = await deliverReply(working, baseThread.messages, userMessage.content, attachmentsToSend);
    if (!delivered && attachmentsToSend.length) {
      // Restore the attachments so the user can retry without re-picking.
      setPendingAttachments((current) => [...attachmentsToSend, ...current].slice(0, 4));
    }
  }, [activeThread, attachmentBusy, busy, deliverReply, draft, pendingAttachments]);

  const handleRegenerate = useCallback(async (message: ChatMessage) => {
    if (!activeThread || busy) return;
    const index = activeThread.messages.findIndex((item) => item.id === message.id);
    if (index < 0) return;
    const previousUser = [...activeThread.messages.slice(0, index)].reverse().find((item) => item.role === 'user');
    if (!previousUser) {
      setError('এই উত্তরের আগের প্রশ্নটি পাওয়া যায়নি।');
      return;
    }
    // Include the original attachments again when re-asking, mirroring chat.
    const attachmentsToSend: AgenticAttachmentInput[] = (previousUser.attachments ?? []).map((reference) => ({ reference }));
    const replacement: ChatMessage = {
      id: createMessageId('dev-assistant'),
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
    };
    const working: DeveloperThread = {
      ...activeThread,
      messages: [...activeThread.messages.slice(0, index), replacement],
      updatedAt: new Date().toISOString(),
    };
    setBusy(true);
    setError(null);
    setActiveThread(working);
    await deliverReply(working, activeThread.messages.slice(0, index), previousUser.content, attachmentsToSend);
  }, [activeThread, busy, deliverReply]);

  const playMessage = useCallback((message: ChatMessage) => {
    if (!settings.voiceOutputEnabled) return;
    if (speakingMessageId === message.id) {
      stopSpeaking();
      speakingOwnerRef.current = null;
      setSpeakingMessageId(null);
      return;
    }
    setError(null);
    // Settle the previous utterance BEFORE publishing the new active id:
    // speak() stops the previous playback synchronously and its onStopped
    // callback must not clear the answer that replaced it.
    stopSpeaking();
    speakingOwnerRef.current = message.id;
    setSpeakingMessageId(message.id);
    const release = () => {
      if (speakingOwnerRef.current !== message.id) return false;
      speakingOwnerRef.current = null;
      setSpeakingMessageId(null);
      return true;
    };
    // Phase 3: Developer mode TTS uses the same resolved Jarvis voice locale
    // and owner pronunciation dictionary as Main Chat.
    const spokenText = applyPronunciationDictionary(message.content, settings.pronunciationDictionary ?? {});
    const ttsLocale = resolveJarvisVoiceLocale(
      settings.jarvisVoiceLanguage,
      settings.voiceLanguage ?? 'bn-BD',
    ).ttsLocale;
    const started = speak(spokenText, ttsLocale, {
      onDone: release,
      onStopped: release,
      onError: () => {
        if (release()) {
          setError('উত্তরটি শোনানো যায়নি। আবার চেষ্টা করুন।');
        }
      },
    }, settings.voiceIdentifier);
    if (!started) release();
  }, [
    settings.jarvisVoiceLanguage,
    settings.pronunciationDictionary,
    settings.voiceIdentifier,
    settings.voiceLanguage,
    settings.voiceOutputEnabled,
    speakingMessageId,
  ]);

  const pickAttachment = useCallback(async () => {
    if (attachmentBusy || pendingAttachments.length >= 4) return;
    setAttachmentBusy(true);
    setError(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        multiple: true,
        copyToCacheDirectory: true,
        type: ['image/*', 'text/plain', 'text/markdown', 'text/csv', 'application/json'],
      });
      if (picked.canceled) return;
      const available = Math.max(0, 4 - pendingAttachments.length);
      if (picked.assets.length > available) setError('একবারে সর্বোচ্চ ৪টি attachment রাখা যাবে।');
      const extensionMime: Record<string, string> = {
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
        txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown',
        csv: 'text/csv', json: 'application/json',
      };
      for (const file of picked.assets.slice(0, available)) {
        let fileSize: number | undefined = file.size;
        if (typeof fileSize !== 'number' || fileSize <= 0) {
          const fileInfo = await FileSystem.getInfoAsync(file.uri);
          fileSize = 'size' in fileInfo && typeof fileInfo.size === 'number' ? fileInfo.size : undefined;
        }
        if (typeof fileSize !== 'number' || fileSize <= 0 || fileSize > 1_000_000) {
          setError(file.name + ': ফাইলের আকার ১ MB-এর মধ্যে হতে হবে।');
          continue;
        }
        const extension = file.name.toLowerCase().split('.').pop() ?? '';
        const mimeType = file.mimeType && file.mimeType !== 'application/octet-stream'
          ? file.mimeType
          : extensionMime[extension] ?? '';
        const isImage = ['image/png', 'image/jpeg', 'image/webp'].includes(mimeType);
        const isText = ['text/plain', 'text/markdown', 'text/csv', 'application/json'].includes(mimeType);
        if (!isImage && !isText) {
          setError(file.name + ': PNG, JPEG, WebP, TXT, Markdown, CSV বা JSON ফাইল ব্যবহার করুন।');
          continue;
        }
        const base64 = isImage
          ? await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 })
          : undefined;
        const text = isText ? (await FileSystem.readAsStringAsync(file.uri)).slice(0, 20_000) : undefined;
        const uploaded = await uploadAgentAttachment(file.uri, file.name, mimeType);
        setPendingAttachments((current) => [...current, { reference: uploaded, ...(base64 ? { base64 } : {}), ...(text !== undefined ? { text } : {}) }].slice(0, 4));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ফাইল সংযুক্ত করা যায়নি।');
    } finally {
      setAttachmentBusy(false);
    }
  }, [attachmentBusy, pendingAttachments.length]);

  const removePendingAttachment = useCallback((attachment: AgenticAttachmentInput) => {
    setPendingAttachments((current) => current.filter((item) => item.reference.id !== attachment.reference.id));
    void deleteAttachment(attachment.reference.id).catch((cause) => {
      setPendingAttachments((current) => [...current, attachment].slice(0, 4));
      setError(cause instanceof Error ? cause.message : 'Attachment মুছতে সমস্যা হয়েছে।');
    });
  }, []);

  // Manual dictation only: the transcript lands in the editable draft and is
  // never auto-sent from here (same contract as the main chat manual mic).
  const toggleDictation = useCallback(async () => {
    if (dictating) {
      stopDictationRef.current?.();
      stopDictationRef.current = null;
      setDictating(false);
      return;
    }
    if (!settings.voiceInputEnabled) {
      setError('Settings থেকে Voice Input চালু করুন।');
      return;
    }
    if (!settings.voiceProcessingConsent) {
      setError('ভয়েস ব্যবহারের জন্য Settings-এ Voice Consent সক্ষম করুন।');
      return;
    }
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
        setError(getVoiceErrorMessage('permission_denied'));
        return;
      }
    }
    setError(null);
    setDictating(true);
    stopDictationRef.current = dictateOnce({
      // Phase 3: same resolved Jarvis locale as main chat (auto = voiceLanguage).
      lang: resolveJarvisVoiceLocale(settings.jarvisVoiceLanguage, settings.voiceLanguage ?? 'bn-BD').sttLocale,
      continuous: false,
      onTranscript: (transcript, isFinal) => {
        const clean = transcript.trim().slice(0, 4000);
        if (clean) setDraft(clean);
        if (isFinal) {
          setDictating(false);
          stopDictationRef.current = null;
        }
      },
      onDone: () => {
        setDictating(false);
        stopDictationRef.current = null;
      },
      onError: (errorType) => {
        setDictating(false);
        stopDictationRef.current = null;
        setError(getVoiceErrorMessage(errorType));
      },
    });
  }, [dictating, settings.jarvisVoiceLanguage, settings.voiceInputEnabled, settings.voiceLanguage, settings.voiceProcessingConsent]);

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

      {/* Conversation view: setup controls move out of the way so the chat
          body fills the screen like Simple Chat. A compact action bar and a
          live terminal strip stay pinned under the header instead. */}
      {activeThread ? (
        <>
          <View style={[styles.compactBar, { borderBottomColor: colors.border, backgroundColor: colors.card }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="নতুন চ্যাট D"
              onPress={() => void handleNewChat()}
              style={[styles.compactButton, { backgroundColor: colors.primary }]}
            >
              <Feather name="plus" size={14} color={colors.primaryForeground} />
              <Text style={{ color: colors.primaryForeground, fontSize: 12, fontWeight: '700' }}>নতুন চ্যাট D</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="চ্যাট স্টোরি D"
              onPress={() => setShowStory((current) => !current)}
              style={[styles.compactButton, { backgroundColor: colors.secondary, borderWidth: 1, borderColor: colors.border }]}
            >
              <Feather name="clock" size={14} color={colors.foreground} />
              <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: '700' }}>চ্যাট স্টোরি D</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="টার্মিনাল অবস্থা"
              onPress={() => setLogsOpen((current) => !current)}
              style={[styles.compactButton, { backgroundColor: colors.secondary, borderWidth: 1, borderColor: colors.border }]}
            >
              <View style={[styles.terminalDot, { backgroundColor: engineState === 'running' ? '#22c55e' : colors.mutedForeground }]} />
              <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: '700' }}>
                Terminal{engineState === 'running' ? ' · live' : ''}
              </Text>
            </Pressable>
          </View>
          {engineState === 'running' || engineState === 'starting' || logs.length > 0 ? (
            <View style={[styles.terminalStrip, { backgroundColor: colors.input, borderBottomColor: colors.border }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={logsOpen ? 'টার্মিনাল লগ সংকুচিত করুন' : 'টার্মিনাল লগ বড় করুন'}
                onPress={() => setLogsOpen((current) => !current)}
                style={styles.terminalStripHeader}
              >
                <Feather name="terminal" size={14} color={colors.primary} />
                <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: '700', flex: 1 }}>
                  Terminal{engineState === 'running' ? ' · live output' : engineState === 'starting' ? ' · starting' : ''}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>{logs.length} lines</Text>
                <Feather name={logsOpen ? 'chevron-up' : 'chevron-down'} size={15} color={colors.mutedForeground} />
              </Pressable>
              {(logsOpen ? logs.slice(-12) : logs.slice(-3)).map((entry) => (
                <Text key={entry.id} numberOfLines={2} style={[styles.terminalLine, { color: colors.foreground }]}>
                  {entry.text}
                </Text>
              ))}
              {engineState !== 'running' && engineState !== 'starting' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Terminal চালু করুন"
                  onPress={() => void handleEnableEngine()}
                  style={[styles.terminalEnableButton, { backgroundColor: colors.primary }]}
                >
                  <Text style={{ color: colors.primaryForeground, fontSize: 12, fontWeight: '700' }}>Terminal চালু করুন</Text>
                </Pressable>
              ) : null}
              {engineError ? (
                <Text numberOfLines={2} style={{ color: colors.destructive, fontSize: 11 }}>{engineError}</Text>
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}

      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, activeThread ? styles.contentGrow : null, { paddingBottom: Math.max(insets.bottom, 12) + 12 }]}
      >
        {!activeThread ? (
          <>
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
          </>
        ) : null}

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

        {activeThread && activeThread.messages.length > 0 ? (
          activeThread.messages.map((item) => (
            <ChatMessageItem
              key={item.id}
              item={item}
              colors={colors}
              busy={busy}
              voiceOutputEnabled={settings.voiceOutputEnabled}
              speakingMessageId={speakingMessageId}
              onOpenYouTube={() => undefined}
              onPlayMessage={playMessage}
              onShareMessage={(message) => {
                void Share.share({ message: message.content }).catch(() => undefined);
              }}
              onExpertReview={(content) => {
                setExpertReviewDraft(content);
                router.push('/(tabs)/settings?section=developer' as never);
              }}
              onRegenerate={(message) => void handleRegenerate(message)}
            />
          ))
        ) : (
          <View style={styles.welcomeEmpty}>
            <Feather name="terminal" size={34} color={colors.primary} />
            <Text style={[styles.welcomeTitle, { color: colors.foreground }]}>
              {activeThread ? 'নতুন ডেভেলপার চ্যাট' : 'ডেভেলপার চ্যাট শুরু করুন'}
            </Text>
            <Text style={[styles.welcomeSub, { color: colors.mutedForeground }]}>
              কোড, প্রজেক্ট ও QA নিয়ে প্রশ্ন করুন — টার্মিনাল চালু থাকলে উপরে তার live output দেখা যাবে।
            </Text>
            <View style={styles.chipRow}>
              {['প্রজেক্টের গঠন দেখাও', 'একটা ছোট কোড লিখে দাও', 'সিস্টেম তথ্য দেখাও'].map((suggestion) => (
                <Pressable
                  key={suggestion}
                  accessibilityRole="button"
                  accessibilityLabel={suggestion}
                  onPress={() => setDraft(suggestion)}
                  style={[styles.chip, { borderColor: colors.border, backgroundColor: colors.card }]}
                >
                  <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: '600' }}>{suggestion}</Text>
                </Pressable>
              ))}
            </View>
            {!activeThread ? (
              <Text style={{ color: colors.mutedForeground, fontSize: 12, textAlign: 'center' }}>
                শুরু করতে “নতুন চ্যাট D” চাপুন।
              </Text>
            ) : null}
          </View>
        )}

        {error ? <Text style={{ color: colors.destructive, fontSize: 13 }}>{error}</Text> : null}
      </ScrollView>

      <ChatComposer
        colors={palette}
        insets={insets}
        compactLayout={compactLayout}
        responsiveScale={responsiveScale}
        fontScale={fontScale}
        draft={draft}
        onChangeDraft={setDraft}
        onSend={() => void handleSend()}
        onPickAttachment={() => void pickAttachment()}
        pendingAttachments={pendingAttachments}
        onRemoveAttachment={removePendingAttachment}
        attachmentBusy={attachmentBusy}
        busy={busy}
        voiceSessionMode={dictating ? 'manual' : null}
        listening={dictating}
        transcribing={false}
        voiceInputEnabled={settings.voiceInputEnabled}
        voiceProcessingConsent={settings.voiceProcessingConsent}
        onToggleVoice={() => void toggleDictation()}
        onStartLiveVoice={() => setError('লাইভ ভয়েস কথোপকথন ডেভেলপার চ্যাটে এখনো নেই — mic বাটন দিয়ে বলুন, লেখা draft-এ আসবে।')}
        onStopLiveVoice={() => setError('লাইভ ভয়েস কথোপকথন ডেভেলপার চ্যাটে এখনো নেই — mic বাটন দিয়ে বলুন, লেখা draft-এ আসবে।')}
      />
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
  contentGrow: { flexGrow: 1 },
  compactBar: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1 },
  compactButton: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  terminalDot: { width: 8, height: 8, borderRadius: 4 },
  terminalStrip: { paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1, gap: 3 },
  terminalStripHeader: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 28 },
  terminalLine: { fontFamily: 'monospace', fontSize: 11, lineHeight: 15 },
  terminalEnableButton: { alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, marginTop: 4 },
  welcomeEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 32, paddingHorizontal: 8 },
  welcomeTitle: { fontSize: 18, fontWeight: '800', textAlign: 'center' },
  welcomeSub: { fontSize: 13, lineHeight: 20, textAlign: 'center', maxWidth: 340 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 6 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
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
