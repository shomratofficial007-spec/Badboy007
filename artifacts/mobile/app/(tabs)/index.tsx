import { Feather } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Alert,
  Animated,
  FlatList,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  Share,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
// Adaptive keyboard avoiding on every platform and every screen size (works with the app-wide KeyboardProvider).
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { ChatComposer } from '@/components/chat/ChatComposer';
import { ChatDrawer } from '@/components/chat/ChatDrawer';
import { ChatHeader } from '@/components/chat/ChatHeader';
import { ChatMessageItem } from '@/components/chat/ChatMessageItem';
import { ChatModal } from '@/components/chat/ChatModal';
import { ChatWelcome } from '@/components/chat/ChatWelcome';
import { ChatAgentStatusStrip } from '@/components/chat/ChatAgentStatusStrip';
import { ChatErrorBanner } from '@/components/chat/ChatErrorBanner';
import {
  getChatHeaderStatusColor,
  getChatHeaderStatusText,
  getFloatingVoiceStatusText,
} from '@/lib/assistant/chatVoiceStatus';
import { getChatSendBlockReason, isEmptyChatSend } from '@/lib/assistant/chatSendGuards';
import { VOICE_RECORDING_OPTIONS, VOICE_RETRY_TTL_MS, newMessage, chatScreenStyles } from '@/lib/assistant/chatScreenShared';
import {
  cleanSongQuery,
  isGeneralMusicRequest,
} from '@/lib/assistant/youtube';
import { useAssistant } from '@/context/AssistantContext';
import { useOwnerAuth } from '@/context/OwnerAuthContext';
import { isOwnerLoginRequiredError } from '@/lib/assistant/ownerAuth';
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import { deleteAttachment, searchAgentMemory, streamAgenticReply, streamReply, transcribeAudio, transcribeRecordedAudio, uploadAgentAttachment, type AgenticAttachmentInput, type AgentRouteStatus, type AgentStageStatus } from '@/lib/assistant/api';
import {
  dictateOnce,
  getVoiceErrorMessage,
  getVoiceLanguageLabel,
  isDictationAvailable,
  isSpeechActive,
  speak,
  stopSpeaking,
  shouldFallbackToRecordedDictation,
  shouldUseNativeAndroidDictation,
  shouldStopVoiceRecordingForSilence,
  toggleQuickVoiceLanguage,
  updateVoiceRecordingLifecycle,
  isVoiceActivityFrame,
  updateVoiceActivityWindow,
} from '@/lib/assistant/voice';
import type { ChatMessage } from '@/lib/assistant/types';
import { assertBrowserRecordingSize, assertBrowserTranscript, blobToBase64, isBrowserRecordingSupported, resolveBrowserRecordingFormat, resolveBrowserVoiceFallback, startBrowserRecording } from '@/lib/assistant/browserRecording';
import { useColors } from '@/hooks/useColors';
import { isNearLatestMessageList } from '@/lib/assistant/chatHistoryScroll';
import { getResponsiveScale, shouldUseCompactLayout } from '@/lib/assistant/responsiveLayout';
import { dismissKeyboardOnBack } from '@/lib/assistant/keyboardBehavior';
import { getOfflineWakeWordStatus, setWakeWordBargeInEnabled, startOfflineWakeWord, stopOfflineWakeWord, subscribeToWakeWord, subscribeToWakeWordStatus } from '@/lib/assistant/wakeWord';
import {
  applyPronunciationDictionary,
  decideBargeIn,
  hasRealSpeechOnset,
  resolveJarvisVoiceLocale,
  shouldKeepForegroundListeningLoop,
} from '@/lib/assistant/jarvisVoicePhase3';
import { clearJarvisAlertSpeechQueue, setJarvisUserSpeaking } from '@/lib/assistant/jarvisAlertDelivery';
import {
  jarvisClient,
  jarvisFallsBackToChat,
  subscribeJarvisState,
  type JarvisMode,
} from '@/lib/assistant/jarvisMode';
import { getActiveCustomSkillContext } from '@/lib/assistant/skillStorage';
import { loadEnabledPluginIds } from '@/lib/assistant/pluginStorage';
import { getDeveloperModeSkillContext } from '@/lib/assistant/developerModeSkill';
import { createStreamChunkBuffer } from '@/lib/assistant/streamChunkBuffer';
import { buildConversationTranscript } from '@/lib/assistant/chatTranscript';
import { createWakeWordLifecycle } from '@/lib/assistant/wakeWordLifecycle';
import { runWakeWordRetry } from '@/lib/assistant/wakeWordRetry';
import { createChatLatencyTracker } from '@/lib/assistant/chatLatencyMetrics';
import { buildDeveloperMemoryContext } from '@/lib/assistant/developerMemoryContext';
import { listDeveloperProjects } from '@/lib/assistant/developerData';
import { subscribeToTerminalStatus } from '@/lib/assistant/terminalEngine';
import {
  isScreenAwarenessEnabled,
  openScreenAwarenessSettings,
  readVisibleScreenText,
  setFloatingAssistantStatus,
  showFloatingAssistant,
  subscribeToFloatingAssistantStop,
} from '@/lib/assistant/jarvis';
import {
  appendScreenContextToDraft,
  buildScreenContextDraft,
  CHAT_DRAFT_MAX_LENGTH,
  resolveScreenContextKeepPolicy,
  type ScreenContextKeepPolicy,
} from '@/lib/assistant/screenContextCore';
import {
  shouldAutoSubmitVoiceTranscript,
  shouldAutoSpeakTextReply,
  shouldContinueVoiceConversation,
  shouldContinueVoiceSession,
  shouldSpeakAssistantReply,
  shouldExpireWakeWordFollowup,
  getWakeResumeDecision,
  VOICE_MAX_RECORDING_MS,
  WAKE_WORD_FOLLOWUP_TIMEOUT_MS,
  VOICE_STANDBY_NOTIFICATION_TEXT,
  isVoiceTranscriptEligibleForAutoSubmit,
  resolveVoiceSubmission,
} from '@/lib/assistant/voiceConversation';

export default function ChatScreen() {
  const colors = useColors();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const compactLayout = shouldUseCompactLayout(windowWidth, fontScale);
  const responsiveScale = getResponsiveScale(windowWidth);
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const routeParams = useLocalSearchParams<{
    screen_context?: string | string[];
    screen_context_type?: string | string[];
    action?: string | string[];
  }>();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerModal, setDrawerModal] = useState<'search' | 'history' | 'options' | 'newChat' | 'tools' | null>(null);
  const [chatSearch, setChatSearch] = useState('');
  const { messages, setMessages, settings, updateSettings, setExpertReviewDraft, storageError, clearChat: clearPersistedChat, conversationEpochRef, registerConversationResetHandler } = useAssistant();
  const { signOut } = useOwnerAuth();
  const [draft, setDraft] = useState('');
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const [busy, setBusy] = useState(false);
  const [improving, setImproving] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceSessionMode, setVoiceSessionMode] = useState<'wake' | 'manual' | 'live' | null>(null);
  const [voiceStandbyOffline, setVoiceStandbyOffline] = useState(false);
  const [wakeWordReady, setWakeWordReady] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [jarvisMode, setJarvisMode] = useState<JarvisMode>('off');
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  const foregroundListeningSuppressedRef = useRef(false);
  const foregroundLoopOwnedRef = useRef(false);
  const keyboardVisibleRef = useRef(false);

  useEffect(() => {
    const showSubscription = Keyboard.addListener('keyboardDidShow', () => {
      keyboardVisibleRef.current = true;
    });
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => {
      keyboardVisibleRef.current = false;
    });
    const backSubscription = BackHandler.addEventListener('hardwareBackPress', () =>
      dismissKeyboardOnBack(keyboardVisibleRef.current, () => Keyboard.dismiss()),
    );
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
      backSubscription.remove();
    };
  }, []);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  // Identifies which playback currently owns the active speaking state, so a
  // replaced utterance's synchronous onStopped callback cannot clear the new one.
  const speakingOwnerRef = useRef<string | null>(null);
  // Text currently being spoken in a voice turn, shown on the bubble so the
  // user sees the reply being read aloud in background conversations.
  const [speakingText, setSpeakingText] = useState('');
  const [wakeDetected, setWakeDetected] = useState(false);
  const [selectedLang, setSelectedLang] = useState<string>(settings.voiceLanguage);
  const [error, setError] = useState<string | null>(null);
  const [pendingVoiceRetryUri, setPendingVoiceRetryUri] = useState<string | null>(null);
  // Retryable transcription failures stay separate from the general chat banner
  // so unrelated actions (for example playing an answer) cannot hide the retry
  // control while the cached recording is still alive.
  const [voiceRetryError, setVoiceRetryError] = useState<string | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<AgenticAttachmentInput[]>([]);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [agentRouteStatus, setAgentRouteStatus] = useState<AgentRouteStatus | null>(null);
  const [agentStageStatus, setAgentStageStatus] = useState<AgentStageStatus | null>(null);
  // PRIORITY 9: live chain provider label for the "Badboy ভাবছে… (Groq)" status.
  const [chainProviderLabel, setChainProviderLabel] = useState<string | null>(null);
  const [awaitingSongName, setAwaitingSongName] = useState(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const isNearLatestMessageRef = useRef(true);
  const stopDictationRef = useRef<(() => void) | null>(null);
  // The active streaming generation (send or regenerate) can be cancelled from
  // the composer Stop button; the ref also blocks a fast double-submit race.
  const activeGenerationRef = useRef<AbortController | null>(null);
  const generationBusyRef = useRef(false);
  // conversationEpochRef is owned by AssistantProvider, so clearing history
  // from Settings invalidates this screen's in-flight generation too.
  const voiceConfidenceRef = useRef<number | null>(null);
  const voiceTranscriptSubmittedRef = useRef(false);
  const sendMessageRef = useRef<(rawText: string) => Promise<boolean>>(async () => false);
  const audioRecorder = useAudioRecorder(VOICE_RECORDING_OPTIONS);
  const audioRecorderState = useAudioRecorderState(audioRecorder, 250);
  const audioRecorderStateRef = useRef(audioRecorderState);
  audioRecorderStateRef.current = audioRecorderState;
  const audioRecordingStartedRef = useRef(false);
  const transcriptionInFlightRef = useRef(false);
  const voiceTurnFinalizationRef = useRef<Promise<void> | null>(null);
  const voiceTurnFinalizingRef = useRef(false);
  const voiceCaptureStartingRef = useRef(false);
  // Set when native Android dictation cannot serve this device/locale; the next
  // capture attempt must use recorded-audio cloud transcription instead.
  const forceRecordedVoiceRef = useRef(false);
  // One-shot timer that retries the failed native turn through the recorded
  // path; stopping the session must cancel it so it cannot open the microphone.
  const forceRecordedRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingVoiceRetryUriRef = useRef<string | null>(null);
  const pendingVoiceRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speechDetectedRef = useRef(false);
  const lastVoiceActivityAtRef = useRef(0);
  const voiceActivityFramesRef = useRef(0);
  const voiceActivityWindowStartedAtRef = useRef(0);
  const voiceSessionActiveRef = useRef(false);
  const voiceSessionModeRef = useRef<'wake' | 'manual' | 'live' | null>(null);
  // Monotonic session token. Every explicit stop and every new session bumps
  // it; delayed recognition callbacks/timers compare it before mutating state
  // or reopening the microphone.
  const voiceSessionEpochRef = useRef(0);
  /** Phase 3 barge-in cooldown anchor (last accepted wake-during-playback interrupt). */
  const lastBargeInRef = useRef<number | null>(null);
  const voiceCaptureAllowedRef = useRef(settings.voiceInputEnabled && settings.voiceProcessingConsent);
  voiceCaptureAllowedRef.current = settings.voiceInputEnabled && settings.voiceProcessingConsent;
  const suppressAutoSpeakForNextReplyRef = useRef(false);
  const wakeFollowupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeFollowupTokenRef = useRef(0);
  const wakeResumePromiseRef = useRef<Promise<void> | null>(null);
  const wakeWordAllowedRef = useRef(false);
  const wakeWordLifecycleRef = useRef<ReturnType<typeof createWakeWordLifecycle> | null>(null);
  const microphonePermissionDeniedRef = useRef(false);
  // One FIFO queue owns every native wake-word start/stop. Effect generations
  // ensure a cleanup or permission rejection cannot mutate newer work.
  const wakeWordLifecycle = wakeWordLifecycleRef.current ?? createWakeWordLifecycle({
    start: startOfflineWakeWord,
    stop: stopOfflineWakeWord,
    isVoiceSessionActive: () => voiceSessionModeRef.current !== null,
  });
  if (wakeWordLifecycleRef.current === null) wakeWordLifecycleRef.current = wakeWordLifecycle;

  // keepPolicy is a required call-site decision, never a silent default:
  // 'head' for a single snapshot's first lines (live/manual capture),
  // 'tail' for chronological multi-capture context (Settings monitoring
  // send, the only multi-capture producer) so the newest capture survives.
  // The deep-link screen_context_type param is only the transport
  // provenance between tabs; the policy itself is decided at each
  // applyScreenContextDraft call site (absent provenance fails loud there).
  const applyScreenContextDraft = useCallback((rawContext: string, keepPolicy: ScreenContextKeepPolicy): boolean => {
    const formatted = buildScreenContextDraft(rawContext, CHAT_DRAFT_MAX_LENGTH, { keep: keepPolicy });
    if (!formatted) return false;
    const existing = draftRef.current.trim();
    if (!existing || existing === formatted.trim()) {
      // Auto-send (Settings toggle, default OFF): with an empty composer the
      // captured context goes straight to AI. Any send rejection (busy,
      // offline) falls back to the draft so captured text is never lost.
      // A non-empty composer always uses the append/replace confirmation.
      if (!existing && settings.screenContextAutoSend) {
        setError(null);
        void sendMessageRef.current(formatted)
          .then((sent) => {
            if (!sent) setDraft(formatted);
          })
          .catch(() => setDraft(formatted));
        return true;
      }
      setDraft(formatted);
      setError(null);
      Alert.alert('Screen context প্রস্তুত', 'দৃশ্যমান লেখা Chat draft-এ যোগ হয়েছে। পাঠানোর আগে দেখে নাও।');
      return true;
    }
    Alert.alert(
      'আগে থেকেই লেখা আছে',
      'Chat-এ আগে থেকেই একটি খসড়া আছে। Screen context দিয়ে বদলাবে, নাকি শেষে যোগ করবে?',
      [
        { text: 'বাতিল', style: 'cancel' },
        {
          text: 'শেষে যোগ করুন',
          onPress: () => {
            // Combined budget: the user's existing text is reserved whole; the
            // incoming context gets only the remaining space and applies the
            // call-site keepPolicy explicitly ('head' for single, 'tail' for multi).
            setDraft((current) =>
              appendScreenContextToDraft(current, rawContext, CHAT_DRAFT_MAX_LENGTH, keepPolicy),
            );
            setError(null);
          },
        },
        {
          text: 'বদলে দিন',
          onPress: () => {
            setDraft(formatted);
            setError(null);
          },
        },
      ],
    );
    return true;
  }, [settings.screenContextAutoSend]);

  useEffect(() => {
    const incoming = Array.isArray(routeParams.screen_context) ? routeParams.screen_context[0] : routeParams.screen_context;
    if (!incoming) return;
    const clearDeepLink = () => {
      void Promise.resolve()
        .then(() => router.replace('/(tabs)' as never))
        .catch((cause) => {
          console.warn('Could not clear the Jarvis deep-link route:', cause);
        });
    };
    // Provenance is mandatory: absent/invalid screen_context_type fails loud
    // (drop + log + clear) instead of silently guessing a keep policy, so a
    // forwarder that loses the param cannot flip head/tail behavior.
    const keepPolicy = resolveScreenContextKeepPolicy(routeParams.screen_context_type);
    if (!keepPolicy) {
      console.warn(
        '[screen-context] dropping deep-link context: missing/invalid screen_context_type (expected multi|single)',
      );
      clearDeepLink();
      return;
    }
    if (!applyScreenContextDraft(incoming, keepPolicy)) return;
    clearDeepLink();
  }, [applyScreenContextDraft, routeParams.screen_context, routeParams.screen_context_type, router]);

  // Phase 3: Jarvis voice-language preference drives STT+TTS locale; `auto`
  // keeps the existing voiceLanguage exactly, so default behaviour is unchanged.
  useEffect(() => {
    setSelectedLang(resolveJarvisVoiceLocale(settings.jarvisVoiceLanguage, settings.voiceLanguage).sttLocale);
  }, [settings.jarvisVoiceLanguage, settings.voiceLanguage]);
  // Phase 3: push the barge-in setting to the native wake gate (default ON).
  // The root layout also syncs this at app start so it applies even when the
  // Chat screen is not mounted.
  useEffect(() => {
    setWakeWordBargeInEnabled(settings.jarvisBargeIn !== false);
  }, [settings.jarvisBargeIn]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => subscription.remove();
  }, []);
  // Phase 3 foreground listening: know the Jarvis mode while the setting is
  // on, react immediately to mode changes from Jarvis Mode, and refresh on
  // foreground resume / periodic poll.
  useEffect(() => {
    if (!settings.jarvisForegroundListening) {
      setJarvisMode('off');
      return;
    }
    let cancelled = false;
    const apply = (next: { mode: JarvisMode }) => {
      if (!cancelled) setJarvisMode(next.mode);
    };
    const refresh = () => {
      void jarvisClient.getState().then(apply).catch(() => undefined);
    };
    const stateSubscription = subscribeJarvisState(apply);
    refresh();
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') refresh();
    }, 20_000);
    return () => {
      cancelled = true;
      stateSubscription.remove();
      appStateSubscription.remove();
      clearInterval(timer);
    };
  }, [settings.jarvisForegroundListening]);
  // Phase 3 shared alert delivery busy state: while the user is in a voice
  // session/dictation, proactive alert speech is skipped (no hardcoded false).
  const userSpeakingNow = voiceSessionMode !== null || listening || transcribing;
  useEffect(() => {
    setJarvisUserSpeaking('chat', userSpeakingNow);
  }, [userSpeakingNow]);
  useEffect(() => () => {
    setJarvisUserSpeaking('chat', false);
  }, []);
  useEffect(() => {
    if (!settings.voiceOutputEnabled) {
      stopSpeaking();
      speakingOwnerRef.current = null;
      setSpeakingMessageId(null);
      setSpeakingText('');
    }
  }, [settings.voiceOutputEnabled]);

  // Audio Visualizer Bar & Core Pulse Animations
  const barAnim1 = useRef(new Animated.Value(12)).current;
  const barAnim2 = useRef(new Animated.Value(24)).current;
  const barAnim3 = useRef(new Animated.Value(18)).current;
  const barAnim4 = useRef(new Animated.Value(30)).current;
  const corePulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (busy || speakingMessageId) {
      const visualizerLoop = Animated.loop(
        Animated.parallel([
          Animated.sequence([
            Animated.timing(barAnim1, { toValue: 32, duration: 300, useNativeDriver: false }),
            Animated.timing(barAnim1, { toValue: 10, duration: 300, useNativeDriver: false }),
          ]),
          Animated.sequence([
            Animated.timing(barAnim2, { toValue: 14, duration: 400, useNativeDriver: false }),
            Animated.timing(barAnim2, { toValue: 36, duration: 400, useNativeDriver: false }),
          ]),
          Animated.sequence([
            Animated.timing(barAnim3, { toValue: 38, duration: 250, useNativeDriver: false }),
            Animated.timing(barAnim3, { toValue: 12, duration: 250, useNativeDriver: false }),
          ]),
          Animated.sequence([
            Animated.timing(barAnim4, { toValue: 16, duration: 350, useNativeDriver: false }),
            Animated.timing(barAnim4, { toValue: 34, duration: 350, useNativeDriver: false }),
          ]),
          Animated.sequence([
            Animated.timing(corePulse, { toValue: 1.25, duration: 600, useNativeDriver: true }),
            Animated.timing(corePulse, { toValue: 1, duration: 600, useNativeDriver: true }),
          ]),
        ])
      );
      visualizerLoop.start();
      return () => visualizerLoop.stop();
    } else {
      barAnim1.setValue(10);
      barAnim2.setValue(16);
      barAnim3.setValue(12);
      barAnim4.setValue(14);
      corePulse.setValue(1);
    }
  }, [listening, busy, speakingMessageId, barAnim1, barAnim2, barAnim3, barAnim4, corePulse]);

  useEffect(() => {
    if (!listening) return;
    const meter = audioRecorderState.metering;
    const level = typeof meter === 'number' && Number.isFinite(meter)
      ? Math.max(0, Math.min(1, (meter + 45) / 25))
      : 0;
    Animated.parallel([
      Animated.timing(barAnim1, { toValue: 6 + level * 30, duration: 120, useNativeDriver: false }),
      Animated.timing(barAnim2, { toValue: 8 + level * 24, duration: 120, useNativeDriver: false }),
      Animated.timing(barAnim3, { toValue: 6 + level * 34, duration: 120, useNativeDriver: false }),
      Animated.timing(barAnim4, { toValue: 8 + level * 27, duration: 120, useNativeDriver: false }),
      Animated.timing(corePulse, { toValue: 1 + level * 0.2, duration: 120, useNativeDriver: true }),
    ]).start();
  }, [listening, audioRecorderState.metering, barAnim1, barAnim2, barAnim3, barAnim4, corePulse]);

  const releasePendingVoiceRetryFile = useCallback(() => {
    if (pendingVoiceRetryTimerRef.current) {
      clearTimeout(pendingVoiceRetryTimerRef.current);
      pendingVoiceRetryTimerRef.current = null;
    }
    const pendingUri = pendingVoiceRetryUriRef.current;
    pendingVoiceRetryUriRef.current = null;
    if (pendingUri) {
      void FileSystem.deleteAsync(pendingUri, { idempotent: true }).catch(() => undefined);
    }
    return pendingUri;
  }, []);

  const clearPendingVoiceRetry = useCallback(() => {
    releasePendingVoiceRetryFile();
    setPendingVoiceRetryUri(null);
    setVoiceRetryError(null);
  }, [releasePendingVoiceRetryFile]);

  const retainVoiceRecordingForRetry = useCallback((recordingUri: string) => {
    // A newer failed turn replaces the previous pending recording; never leak cache files.
    releasePendingVoiceRetryFile();
    pendingVoiceRetryUriRef.current = recordingUri;
    setPendingVoiceRetryUri(recordingUri);
    pendingVoiceRetryTimerRef.current = setTimeout(() => {
      pendingVoiceRetryTimerRef.current = null;
      const expiredUri = pendingVoiceRetryUriRef.current;
      pendingVoiceRetryUriRef.current = null;
      if (expiredUri) {
        void FileSystem.deleteAsync(expiredUri, { idempotent: true }).catch(() => undefined);
      }
      setPendingVoiceRetryUri(null);
      setVoiceRetryError(null);
    }, VOICE_RETRY_TTL_MS);
  }, [releasePendingVoiceRetryFile]);

  const releaseSpeakingOwner = useCallback((owner: string) => {
    if (speakingOwnerRef.current !== owner) return false;
    speakingOwnerRef.current = null;
    setSpeakingMessageId(null);
    setSpeakingText('');
    return true;
  }, []);

  const claimSpeakingOwner = useCallback((owner: string) => {
    // Settle the previous utterance BEFORE publishing the new active owner:
    // speak() stops the previous playback synchronously, and that onStopped
    // callback must not clear the playback that is replacing it.
    stopSpeaking();
    speakingOwnerRef.current = owner;
    setSpeakingMessageId(owner);
  }, []);

  const stopCurrentSpeechPlayback = useCallback(() => {
    stopSpeaking();
    speakingOwnerRef.current = null;
    setSpeakingMessageId(null);
    setSpeakingText('');
  }, []);

  const speakVoiceReply = useCallback(async (text: string, voiceSessionAtEntry = false) => {
    // A voice turn can lose its active flag while the reply streams (user
    // stop / session-end cleanup sets it false). The entry capture keeps
    // that turn's spoken answer alive; an explicit stop during streaming
    // clears the capture at the call site via suppressAutoSpeak.
    if (!shouldSpeakAssistantReply(voiceSessionAtEntry || voiceSessionActiveRef.current, settings.voiceOutputEnabled) || !text.trim()) return;
    const spokenText = applyPronunciationDictionary(text, settings.pronunciationDictionary ?? {});
    // Never speak over an active recognizer/recorder: release the mic and
    // switch the audio session to playback first (TTS stays silent while
    // the session is in recording mode — verified on device).
    stopDictationRef.current?.();
    stopDictationRef.current = null;
    await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    // Mark the in-flight speech so the toggle equalizer keeps animating and
    // the bubble shows "বলছি: <reply>" while the AI is actually speaking —
    // previously voice-turn speech set no speaking state, so both froze.
    const owner = 'voice-reply';
    await new Promise<void>((resolve) => {
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        releaseSpeakingOwner(owner);
        resolve();
      };
      claimSpeakingOwner(owner);
      setSpeakingText(text);
      // Voice turns run in the background bubble by design: allow playback
      // to continue there instead of being stopped on AppState change.
      const started = speak(spokenText, selectedLang, {
        onDone: settle,
        onError: settle,
        onStopped: settle,
      }, settings.voiceIdentifier, { allowBackgroundPlayback: true });
      if (!started) settle();
    });
  }, [claimSpeakingOwner, releaseSpeakingOwner, selectedLang, settings.pronunciationDictionary, settings.voiceIdentifier, settings.voiceOutputEnabled]);

  const speakReplyMessage = useCallback(async (messageId: string, text: string) => {
    if (!settings.voiceOutputEnabled || !text.trim()) return;
    const spokenText = applyPronunciationDictionary(text, settings.pronunciationDictionary ?? {});
    // Same audio-session handling as speakVoiceReply: after a manual voice
    // turn the session is still in recording mode, where Android TTS stays
    // silent (verified on device). Switch to playback BEFORE speaking, or
    // the reply is generated but never heard — the exact bug reported
    // 2026-12-14 ("voice dile ney, reply dei kintu pore sonay na").
    await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    await new Promise<void>((resolve) => {
      let settled = false;
      const settle = (failed: boolean) => {
        if (settled) return;
        settled = true;
        const owned = releaseSpeakingOwner(messageId);
        if (failed && owned) {
          // Never fail silently: the user must know why nothing was heard.
          setError('কণ্ঠে পড়া যায়নি। Settings → Voice থেকে অন্য voice সিলেক্ট করে আবার চেষ্টা করুন।');
        }
        resolve();
      };
      claimSpeakingOwner(messageId);
      const started = speak(spokenText, selectedLang, {
        onDone: () => settle(false),
        onError: () => settle(true),
        onStopped: () => settle(false),
      }, settings.voiceIdentifier);
      if (!started) settle(true);
    });
  }, [claimSpeakingOwner, releaseSpeakingOwner, selectedLang, setError, settings.pronunciationDictionary, settings.voiceIdentifier, settings.voiceOutputEnabled]);

  const resumeWakeWord = useCallback(async () => {
    if (!voiceSessionActiveRef.current || voiceSessionModeRef.current !== null) return;
    if (microphonePermissionDeniedRef.current) {
      voiceSessionActiveRef.current = false;
      setWakeWordReady(false);
      return;
    }
    // Recording completion and sendMessage can both request a resume. Share one
    // in-flight operation so they cannot race two native service starts.
    if (wakeResumePromiseRef.current) {
      await wakeResumePromiseRef.current;
      return;
    }

    // The whole retry loop is one queue task, so its native start/stop/status
    // calls cannot interleave with an effect restart or cleanup stop.
    // runWakeWordRetry re-checks this generation at every async boundary and
    // releases a listener that opened after ownership was lost.
    const resumeGeneration = wakeWordLifecycle.currentGeneration();
    const resumeTask = wakeWordLifecycle.enqueue(async () => {
      // An effect restart/settings change owns the newer generation; do not
      // let this older resume sequence start a listener for it.
      if (!wakeWordLifecycle.isCurrent(resumeGeneration)) return;
      // A restored voice session (for example the recorded fallback after a
      // native error) owns the microphone now. Never let this older wake
      // resume clear its active flag and cancel the fallback.
      const decision = getWakeResumeDecision(voiceSessionModeRef.current, wakeWordAllowedRef.current);
      if (decision === 'session-active') return;
      if (decision === 'disabled') {
        voiceSessionActiveRef.current = false;
        setWakeWordReady(false);
        return;
      }

      setWakeWordReady(false);
      const outcome = await runWakeWordRetry({
        start: startOfflineWakeWord,
        stop: stopOfflineWakeWord,
        getStatus: getOfflineWakeWordStatus,
        sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
        isCurrent: () => wakeWordLifecycle.isCurrent(resumeGeneration),
        isAllowed: () => wakeWordAllowedRef.current,
        isVoiceSessionActive: () => voiceSessionModeRef.current !== null,
      });

      if (outcome.status === 'listening') {
        if (voiceSessionModeRef.current !== null) return;
        voiceSessionActiveRef.current = false;
        setWakeWordReady(true);
        setWakeDetected(false);
        return;
      }
      if (
        outcome.status === 'stale' ||
        (outcome.status === 'cancelled' && outcome.reason === 'voice-session')
      ) {
        // A newer effect or Voice Mode owns the microphone. Never overwrite
        // its state or let this old retry continue.
        return;
      }
      // A voice session that started while retries were in flight owns the
      // active flag now; never clear it behind that session.
      if (voiceSessionModeRef.current !== null) return;
      if (outcome.status === 'cancelled') {
        voiceSessionActiveRef.current = false;
        setWakeWordReady(false);
        return;
      }

      // Permission-denied must block standby until the user fixes the
      // permission (wakeWordAllowedRef=false). A generic 'failed' outcome
      // (e.g. the listener was still warming up when retries ran out) must
      // NOT block: the service may still reach 'listening' and flip
      // wakeWordReady via the status subscription, and the next
      // session-end/AppState resume has to be allowed to try again within
      // this same foreground session (device-verified: relaunch was the
      // only thing that restarted wake after a failed resume).
      voiceSessionActiveRef.current = false;
      if (outcome.status === 'permission-denied') wakeWordAllowedRef.current = false;
      setWakeWordReady(false);
      // Below-API-26 unsupported platform is expected, not a chat error.
      if (!outcome.message.includes('Android 8 (API 26) or newer')) {
        setError(outcome.message);
      }
    });

    wakeResumePromiseRef.current = resumeTask;
    try {
      await resumeTask;
    } finally {
      if (wakeResumePromiseRef.current === resumeTask) wakeResumePromiseRef.current = null;
    }
  }, [wakeWordLifecycle]);

  const clearWakeFollowupTimer = useCallback(() => {
    wakeFollowupTokenRef.current += 1;
    if (wakeFollowupTimerRef.current) {
      clearTimeout(wakeFollowupTimerRef.current);
      wakeFollowupTimerRef.current = null;
    }
  }, []);

  const setVoiceSession = useCallback((mode: 'wake' | 'manual' | 'live' | null) => {
    const previousMode = voiceSessionModeRef.current;
    // Starting a session (or switching wake -> live) invalidates callbacks and
    // timers from the previous ownership generation. Natural onDone/session-end
    // paths keep the epoch so the same native callback pair (done -> error)
    // can still complete its fallback handling.
    if (mode !== null && previousMode !== mode) voiceSessionEpochRef.current += 1;
    voiceSessionModeRef.current = mode;
    setVoiceSessionMode(mode);
    if (mode !== null) setVoiceStandbyOffline(false);
    voiceSessionActiveRef.current = mode !== null;
    if (mode === null) {
      // An explicit stop cancels a pending recorded-fallback retry.
      forceRecordedVoiceRef.current = false;
      if (forceRecordedRetryTimerRef.current) {
        clearTimeout(forceRecordedRetryTimerRef.current);
        forceRecordedRetryTimerRef.current = null;
      }
    }
    clearWakeFollowupTimer();
  }, [clearWakeFollowupTimer]);

  const ensureVoiceMicrophonePermission = useCallback(async () => {
    const currentPermission = await getRecordingPermissionsAsync();
    if (currentPermission.granted) {
      microphonePermissionDeniedRef.current = false;
      return true;
    }

    const proceed = await new Promise<boolean>((resolve) => {
      Alert.alert(
        'মাইক্রোফোন অনুমতি প্রয়োজন',
        'ভয়েস টাইপিং, Live Voice Conversation এবং Hey Badboy wake-word চালাতে Badboy AI-কে মাইক্রোফোন ব্যবহার করতে হবে। রেকর্ড করা কথা ট্রান্সক্রিপশনের জন্য পাঠানো হবে; Hey Badboy-এর offline detection ফোনেই চলে।',
        [
          { text: 'এখন নয়', style: 'cancel', onPress: () => resolve(false) },
          { text: 'অনুমতি দিন', onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
    });
    if (!proceed) {
      microphonePermissionDeniedRef.current = true;
      setError('মাইক্রোফোন অনুমতি ছাড়া Voice Input চালানো যাবে না।');
      return false;
    }

    const permission = await requestRecordingPermissionsAsync();
    if (permission.granted) {
      microphonePermissionDeniedRef.current = false;
      return true;
    }

    microphonePermissionDeniedRef.current = true;
    setError('মাইক্রোফোন অনুমতি দেওয়া হয়নি। Android App Info থেকে Microphone permission চালু করুন।');
    if (!permission.canAskAgain) {
      Alert.alert(
        'Microphone permission বন্ধ',
        'Android আর permission dialog দেখাবে না। App Info খুলে Microphone permission Allow করুন।',
        [
          { text: 'পরে', style: 'cancel' },
          { text: 'App Info খুলুন', onPress: () => { void Linking.openSettings().catch(() => setError('Android App Info খোলা যায়নি।')); } },
        ],
      );
    }
    return false;
  }, []);

  const startVoiceCapture = useCallback(async (mode: 'wake' | 'manual' | 'live') => {
    // Every delayed continuation below belongs to this session token. An
    // explicit stop (or a newer session) bumps it, so a permission prompt,
    // recorder preparation or recognizer retry that finishes late cannot open
    // the microphone or overwrite the newer session's state.
    const sessionEpoch = voiceSessionEpochRef.current;
    const isSessionCurrent = () => (
      voiceSessionEpochRef.current === sessionEpoch
      && voiceSessionModeRef.current === mode
      && voiceCaptureAllowedRef.current
    );
    const forceRecorded = forceRecordedVoiceRef.current;
    if (!voiceCaptureAllowedRef.current) {
      forceRecordedVoiceRef.current = false;
      return;
    }
    // A native-recognition failure can end the original session while the
    // wake listener is re-armed. The forced recorded fallback is allowed to
    // continue that same session, but only if the user has not stopped it.
    if (!shouldContinueVoiceConversation(mode, voiceSessionActiveRef.current, forceRecorded) || voiceSessionModeRef.current !== mode) {
      // The session was stopped or superseded, so discard the fallback request
      // instead of arming an unrelated future capture.
      forceRecordedVoiceRef.current = false;
      return;
    }
    forceRecordedVoiceRef.current = false;
    if (forceRecorded) voiceSessionActiveRef.current = true;
    if (transcriptionInFlightRef.current) {
      const pendingVoiceTurn = voiceTurnFinalizationRef.current;
      if (!pendingVoiceTurn) return;
      await pendingVoiceTurn;
      if (!isSessionCurrent()) return;
    }
    if (
      voiceCaptureStartingRef.current ||
      transcriptionInFlightRef.current ||
      audioRecordingStartedRef.current ||
      audioRecorder.isRecording
    ) return;

    voiceCaptureStartingRef.current = true;
    clearWakeFollowupTimer();
    try {
      // Permission and recorder preparation run BEFORE the wake listener
      // releases the microphone — neither opens the mic. Previously both
      // waited until after the stop, so capture only started seconds after
      // the user began speaking and the first words were clipped
      // (reported on device, 2026-12-14). Now recording can start the
      // instant the wake AudioRecord releases.
      const permissionGranted = await ensureVoiceMicrophonePermission();
      if (!isSessionCurrent()) return;
      if (!permissionGranted) throw new Error(getVoiceErrorMessage('permission_denied'));
      // Live capture takes over the audio session/microphone. Stop any ongoing
      // reply playback only after permission is granted and this session is
      // still current, so denying permission leaves the reply playing.
      if (mode === 'live') stopCurrentSpeechPlayback();
      const useNativeDictation = !forceRecorded && shouldUseNativeAndroidDictation(Platform.OS, selectedLang, isDictationAvailable());
      if (!useNativeDictation) {
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await audioRecorder.prepareToRecordAsync();
      }
      if (!isSessionCurrent()) {
        // Only release the audio session when no newer session owns it.
        if (voiceSessionModeRef.current === null) {
          await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
        }
        return;
      }
      if (mode !== 'wake' || forceRecorded) {
        // The offline wake listener owns an AudioRecord; stop it before the
        // conversation recorder opens so only one component owns the mic.
        // This stop shares the wake-word FIFO queue with every effect start.
        // A wake-triggered turn that fell back from native dictation also needs
        // this stop because onDone may have re-armed the wake listener.
        await wakeWordLifecycle.enqueueStop().catch(() => undefined);
      }
      if (!isSessionCurrent()) {
        if (voiceSessionModeRef.current === null) {
          await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
        }
        return;
      }
      // Any new capture replaces an older failed recording kept for retry.
      clearPendingVoiceRetry();
      if (useNativeDictation) {
        // Android SpeechRecognizer is the single microphone owner in this path.
        // It supplies partial transcripts and its platform VAD; do not open Expo AudioRecorder too.
        voiceConfidenceRef.current = null;
        voiceTranscriptSubmittedRef.current = false;
        setLiveTranscript('');
        setListening(true);
        setError(null);
        stopDictationRef.current = dictateOnce({
          lang: selectedLang,
          continuous: mode === 'live',
          // Native continuous mode restarts itself after silence/provider ends;
          // never let that timer outlive an explicit Stop.
          shouldContinue: () => voiceSessionEpochRef.current === sessionEpoch,
          onConfidence: (confidence) => { voiceConfidenceRef.current = confidence; },
          onTranscript: (transcript, isFinal) => {
            if (voiceSessionEpochRef.current !== sessionEpoch) return;
            const cleanTranscript = transcript.trim().slice(0, 4000);
            if (!cleanTranscript) return;
            setLiveTranscript(cleanTranscript);
            if (!isFinal) return;
            setDraft(cleanTranscript);
            const activeMode = voiceSessionModeRef.current;
            if (!shouldAutoSubmitVoiceTranscript(settings.autoSubmitVoice, activeMode)) return;
            if (!isVoiceTranscriptEligibleForAutoSubmit(cleanTranscript, voiceConfidenceRef.current)) {
              setError('কথার confidence নিশ্চিত নয়। Transcript যাচাই করে Send চাপুন।');
              return;
            }
            voiceTranscriptSubmittedRef.current = true;
            // Release the continuous recognizer before chat/TTS processing. The
            // sendMessage lifecycle starts a fresh live capture after the reply,
            // preventing overlapping recognizers and assistant-audio feedback.
            if (activeMode === 'live') stopDictationRef.current?.();
            void resolveVoiceSubmission(() => sendMessageRef.current(cleanTranscript)).then((result) => {
              if (voiceSessionEpochRef.current !== sessionEpoch) return;
              if (result.status === 'sent') return;
              // sendMessage clears the composer before its network path; restore the
              // transcript when it declines or fails so the user can retry/edit it.
              voiceTranscriptSubmittedRef.current = false;
              setDraft((current) => current.trim() ? current : cleanTranscript);
              if (result.status === 'failed') {
                setError(
                  result.error instanceof Error
                    ? result.error.message
                    : 'ভয়েস থেকে বার্তা পাঠানো যায়নি। আবার চেষ্টা করুন।',
                );
              }
              if (voiceSessionActiveRef.current) {
                setVoiceSession(null);
                voiceSessionActiveRef.current = true;
                void resumeWakeWord().catch((cause) => {
                  setError(cause instanceof Error ? cause.message : 'Hey Badboy পুনরায় চালু করা যায়নি।');
                });
              }
            }).catch((cause) => {
              if (voiceSessionEpochRef.current !== sessionEpoch) return;
              // Keep unexpected recovery/callback failures from becoming an unhandled rejection.
              voiceTranscriptSubmittedRef.current = false;
              setDraft((current) => current.trim() ? current : cleanTranscript);
              setError(cause instanceof Error ? cause.message : 'ভয়েস বার্তা পাঠাতে সমস্যা হয়েছে।');
              if (voiceSessionActiveRef.current) {
                setVoiceSession(null);
                voiceSessionActiveRef.current = true;
                void resumeWakeWord().catch((resumeCause) => {
                  setError(resumeCause instanceof Error ? resumeCause.message : 'Hey Badboy পুনরায় চালু করা যায়নি।');
                });
              }
            });
          },
          onError: (errorType) => {
            // An explicit stop/newer session invalidates this recognizer.
            if (voiceSessionEpochRef.current !== sessionEpoch) return;
            if (shouldFallbackToRecordedDictation(errorType)) {
              // Native Android dictation cannot handle this locale/service on
              // this device. Restore the active session and reuse the recorded
              // cloud path so the user gets a transcript instead of an error.
              forceRecordedVoiceRef.current = true;
              setVoiceSession(mode);
              const retryEpoch = voiceSessionEpochRef.current;
              setError(null);
              if (forceRecordedRetryTimerRef.current) clearTimeout(forceRecordedRetryTimerRef.current);
              forceRecordedRetryTimerRef.current = setTimeout(() => {
                forceRecordedRetryTimerRef.current = null;
                if (voiceSessionEpochRef.current !== retryEpoch || voiceSessionModeRef.current !== mode) return;
                void startVoiceCapture(mode);
              }, 400);
              return;
            }
            setError(getVoiceErrorMessage(errorType));
            // Some recognizers fire onError without a following onDone.
            // End the session here too so wake-word standby resumes instead
            // of staying stuck in this mode until the next relaunch. A
            // following onDone dedupes through resumeWakeWord's in-flight
            // promise, so this cannot double-start the listener.
            if (voiceSessionModeRef.current) setVoiceSession(null);
            voiceSessionActiveRef.current = true;
            void resumeWakeWord().catch((cause) => {
              setError(cause instanceof Error ? cause.message : 'Hey Badboy পুনরায় চালু করা যায়নি।');
            });
          },
          onDone: () => {
            // Late completion from a session the user already stopped must not
            // clear the newer session's listener ref or re-arm wake behind it.
            if (voiceSessionEpochRef.current !== sessionEpoch) return;
            setListening(false);
            stopDictationRef.current = null;
            setLiveTranscript('');
            if (voiceTranscriptSubmittedRef.current || !voiceSessionActiveRef.current) return;
            if (voiceSessionModeRef.current) setVoiceSession(null);
            voiceSessionActiveRef.current = true;
            void resumeWakeWord().catch((cause) => {
              setError(cause instanceof Error ? cause.message : 'Hey Badboy পুনরায় চালু করা যায়নি।');
            });
          },
        });
        return;
      }
      // Audio session + recorder were already prepared above, before the
      // wake listener released the microphone.
      transcriptionInFlightRef.current = false;
      speechDetectedRef.current = false;
      lastVoiceActivityAtRef.current = 0;
      voiceActivityFramesRef.current = 0;
      voiceActivityWindowStartedAtRef.current = 0;
      audioRecordingStartedRef.current = true;
      audioRecorder.record({ forDuration: VOICE_MAX_RECORDING_MS / 1000 });
      setError(null);
      setListening(true);
      if (mode === 'wake') {
        const token = wakeFollowupTokenRef.current;
        wakeFollowupTimerRef.current = setTimeout(() => {
          if (token !== wakeFollowupTokenRef.current) return;
          if (voiceSessionEpochRef.current !== sessionEpoch) return;
          if (voiceSessionModeRef.current !== 'wake' || !shouldExpireWakeWordFollowup(mode, speechDetectedRef.current) || !audioRecordingStartedRef.current) return;
          wakeFollowupTimerRef.current = null;
          audioRecordingStartedRef.current = false;
          void (async () => {
            try {
              await audioRecorder.stop();
            } catch (cause) {
              if (voiceSessionEpochRef.current !== sessionEpoch) return;
              setError(cause instanceof Error ? cause.message : 'মাইক্রোফোন বন্ধ করা যায়নি।');
              setListening(false);
              setVoiceSession(null);
              return;
            }
            const recordingUri = audioRecorder.uri;
            if (recordingUri) {
              await FileSystem.deleteAsync(recordingUri, { idempotent: true }).catch(() => undefined);
            }
            if (voiceSessionEpochRef.current !== sessionEpoch || voiceSessionModeRef.current !== 'wake') {
              // The user stopped/replaced this session while the recorder was
              // closing; its stop path owns the UI and audio-mode cleanup.
              return;
            }
            setListening(false);
            await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
            setVoiceSession(null);
            voiceSessionActiveRef.current = true;
            await resumeWakeWord();
          })();
        }, WAKE_WORD_FOLLOWUP_TIMEOUT_MS);
      }
    } catch (cause) {
      audioRecordingStartedRef.current = false;
      if (voiceSessionEpochRef.current !== sessionEpoch || voiceSessionModeRef.current !== mode) {
        // The user stopped while permission/recorder startup was pending; the
        // stop path already restored audio mode and wake standby.
        return;
      }
      setListening(false);
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      setError(cause instanceof Error ? cause.message : 'মাইক্রোফোন চালু করা যায়নি।');
      setVoiceSession(null);
      voiceSessionActiveRef.current = true;
      await resumeWakeWord();
    } finally {
      // Do not clear a newer session's start lock when this stale invocation
      // finishes after the user stopped and immediately restarted voice.
      if (voiceSessionEpochRef.current === sessionEpoch) voiceCaptureStartingRef.current = false;
    }
  }, [audioRecorder, clearPendingVoiceRetry, clearWakeFollowupTimer, ensureVoiceMicrophonePermission, resumeWakeWord, selectedLang, settings.autoSubmitVoice, setVoiceSession, stopCurrentSpeechPlayback, wakeWordLifecycle]);

  const pickChatAttachment = useCallback(async () => {
    if (attachmentBusy || (pendingAttachments?.length ?? 0) >= 4) return;
    setAttachmentBusy(true);
    setError(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        multiple: true,
        copyToCacheDirectory: true,
        type: ['image/*', 'text/plain', 'text/markdown', 'text/csv', 'application/json'],
      });
      if (picked.canceled) return;
      const available = Math.max(0, 4 - (pendingAttachments?.length ?? 0));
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
        setPendingAttachments((current) => [...(current ?? []), { reference: uploaded, ...(base64 ? { base64 } : {}), ...(text !== undefined ? { text } : {}) }].slice(0, 4));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ফাইল সংযুক্ত করা যায়নি।');
    } finally {
      setAttachmentBusy(false);
    }
  }, [attachmentBusy, pendingAttachments?.length]);

  const removePendingAttachment = useCallback((attachment: AgenticAttachmentInput) => {
    setPendingAttachments((current) => (current ?? []).filter((item) => item.reference.id !== attachment.reference.id));
    void deleteAttachment(attachment.reference.id).catch((cause) => {
      setPendingAttachments((current) => [...(current ?? []), attachment].slice(0, 4));
      setError(cause instanceof Error ? cause.message : 'Attachment মুছতে সমস্যা হয়েছে।');
    });
  }, [setError]);

  const releaseGeneration = useCallback((controller: AbortController) => {
    if (activeGenerationRef.current === controller) {
      activeGenerationRef.current = null;
      generationBusyRef.current = false;
    }
  }, []);

  const sendMessage = useCallback(async (rawText: string): Promise<boolean> => {
    const text = rawText.trim();
    const attachmentCount = pendingAttachments?.length ?? 0;
    if (isEmptyChatSend(text, attachmentCount)) return false;
    const blocked = getChatSendBlockReason({
      text,
      attachmentCount,
      busy,
      attachmentBusy,
      generationBusy: generationBusyRef.current,
      onlineAI: settings.onlineAI,
      awaitingSongName,
      isGeneralMusicRequest: isGeneralMusicRequest(text),
    });
    if (blocked) {
      setError(blocked);
      return false;
    }
    // Synchronous lock closes the double-submit window before React state
    // updates, while the AbortController powers the composer Stop action.
    const controller = new AbortController();
    const generationEpoch = conversationEpochRef.current;
    const isActiveConversation = () => conversationEpochRef.current === generationEpoch;
    generationBusyRef.current = true;
    activeGenerationRef.current = controller;
    // Capture voice-session ownership now: session-end paths (Stop button,
    // dictation onDone) clear voiceSessionActiveRef while this reply is
    // still streaming, and the finally block must still speak the answer
    // aloud for a voice-originated turn.
    const voiceSessionAtEntry = voiceSessionActiveRef.current;
    Keyboard.dismiss();
    setDraft('');
    setError(null);
    setAgentRouteStatus(null);
    setAgentStageStatus(null);

    let userMessage = newMessage('user', text || 'এই সংযুক্তিগুলো বিশ্লেষণ করো।');
    let answer = newMessage('assistant');
    setMessages((current) => {
      if (!isActiveConversation()) return current;
      return [...current, userMessage, answer];
    });
    setBusy(true);
    setChainProviderLabel(null);

    // Phase 3 router unification: typed text AND voice transcripts enter
    // through this same sendMessage, so the Phase 1 Jarvis answer router
    // gets first chance for both. `no_route` (or any router failure) falls
    // through to the existing chat pipeline below unchanged; side-effecting
    // skills stay behind the server-side approval gate (`needs_approval`
    // only displays a reply here — nothing executes without approval).
    if (!attachmentCount && text && !awaitingSongName) {
      try {
        const routed = await jarvisClient.ask(text);
        if (!jarvisFallsBackToChat(routed.status)) {
          answer = { ...answer, content: routed.reply || 'Jarvis কোনো উত্তর দিতে পারেনি।' };
          const routedAnswer = answer;
          if (isActiveConversation()) {
            setMessages((current) => current.map((message) => message.id === routedAnswer.id ? routedAnswer : message));
            setBusy(false);
            setChainProviderLabel(null);
          }
          releaseGeneration(controller);
          if (!isActiveConversation()) return true;
          if (voiceSessionAtEntry) {
            const speakForced = !suppressAutoSpeakForNextReplyRef.current;
            suppressAutoSpeakForNextReplyRef.current = false;
            await speakVoiceReply(routedAnswer.content, speakForced);
          }
          return true;
        }
      } catch {
        // Router unavailable: ordinary chat below remains the fallback.
      }
    }

    if (awaitingSongName) {
      try {
        setAwaitingSongName(false);
        const cleanTitle = cleanSongQuery(text);
        answer = {
          ...answer,
          content: `"${cleanTitle}" গানটি ইউটিউবে প্লে করা হচ্ছে...`,
        };
        const songAnswer = answer;
        if (isActiveConversation()) {
          setMessages((current) => current.map((message) => message.id === songAnswer.id ? songAnswer : message));
          setBusy(false);
          setChainProviderLabel(null);
        }
        releaseGeneration(controller);
        if (isActiveConversation() && voiceSessionAtEntry) {
          // Same entry-flag contract as the streaming finally block below: the
          // live ref may already be cleared by a session-end path, and a stop
          // pressed during the turn must suppress this reply (and clear the flag).
          const speakForced = !suppressAutoSpeakForNextReplyRef.current;
          suppressAutoSpeakForNextReplyRef.current = false;
          await speakVoiceReply(answer.content, speakForced);
        }
        // Playback handoff: play inside the app now instead of restarting
        // voice capture first — capture would keep the mic listening over the
        // song. The in-app player offers an explicit "open in YouTube app"
        // fallback; the wake-word lifecycle resumes capture on return.
        if (isActiveConversation()) {
          router.push({ pathname: '/youtube-player', params: { q: cleanTitle } } as never);
        }
        return true;
      } finally {
        releaseGeneration(controller);
      }
    }

    if (isGeneralMusicRequest(text)) {
      try {
        setAwaitingSongName(true);
        answer = {
          ...answer,
          content: 'কোন গান শুনতে চাও?',
        };
        const questionAnswer = answer;
        if (isActiveConversation()) {
          setMessages((current) => current.map((message) => message.id === questionAnswer.id ? questionAnswer : message));
          setBusy(false);
          setChainProviderLabel(null);
        }
        releaseGeneration(controller);
        if (!isActiveConversation()) return true;
        if (voiceSessionAtEntry) {
          const speakForced = !suppressAutoSpeakForNextReplyRef.current;
          suppressAutoSpeakForNextReplyRef.current = false;
          await speakVoiceReply(answer.content, speakForced);
          const activeMode = voiceSessionModeRef.current;
          if (activeMode && !voiceTurnFinalizingRef.current && shouldContinueVoiceSession(activeMode, settings.autoSubmitVoice)) await startVoiceCapture(activeMode);
        }
        if (!voiceSessionActiveRef.current && isDictationAvailable() && settings.voiceProcessingConsent) {
          setTimeout(() => {
            setListening(true);
            stopDictationRef.current = dictateOnce({
              lang: selectedLang,
              onTranscript: (songName) => {
                setDraft(songName.slice(0, 4000));
              },
              onError: (errType) => {
                setError(getVoiceErrorMessage(errType));
              },
              onDone: () => {
                setListening(false);
                stopDictationRef.current = null;
              },
            });
          }, 1200);
        } else if (!voiceSessionActiveRef.current) {
          await resumeWakeWord();
        }
        return true;
      } finally {
        releaseGeneration(controller);
      }
    }

    const attachmentsToSend = pendingAttachments ?? [];
    const latencyTracker = createChatLatencyTracker(Date.now(), (metric) => {
      console.info(JSON.stringify({ component: 'badboy-mobile-chat', ...metric }));
    });
    if (attachmentsToSend.length) {
      userMessage = { ...userMessage, attachments: attachmentsToSend.map((item) => item.reference) };
      const messageWithAttachments = userMessage;
      if (isActiveConversation()) {
        setMessages((current) => current.map((message) => message.id === messageWithAttachments.id ? messageWithAttachments : message));
        setPendingAttachments([]);
      }
    }

    try {
      // Project memory is a Developer Mode feature; fast chat makes no project-memory requests.
      const memoryContext = await buildDeveloperMemoryContext(
        settings.developerMode,
        text,
        listDeveloperProjects,
        searchAgentMemory,
      );
      let skillContext = '';
      try {
        const activeCustomSkill = await getActiveCustomSkillContext() ?? '';
        const automaticDeveloperSkill = settings.developerMode ? getDeveloperModeSkillContext() : '';
        skillContext = [automaticDeveloperSkill, activeCustomSkill].filter(Boolean).join('\n\n').slice(0, 4000);
      } catch {
        // An unavailable local skill store must not block ordinary assistant chat.
      }
      let enabledPluginIds: Awaited<ReturnType<typeof loadEnabledPluginIds>> = [];
      try {
        enabledPluginIds = await loadEnabledPluginIds();
      } catch {
        // Corrupt or unavailable plugin settings fail closed: no integration tools are enabled.
      }
      const history = messages.slice(-6).map(({ role, content }) => ({ role, content: content.slice(0, 2000) }));
      const streamBuffer = createStreamChunkBuffer(
        (chunk) => {
          answer = { ...answer, content: answer.content + chunk };
          const snapshot = answer;
          setMessages((current) => {
            if (!isActiveConversation()) return current;
            return current.map((message) => message.id === snapshot.id ? snapshot : message);
          });
          latencyTracker.markFirstUiUpdate();
        },
        requestAnimationFrame,
        cancelAnimationFrame,
      );
      try {
        await streamAgenticReply(
          text,
          settings,
          history,
          streamBuffer.push,
          memoryContext,
          skillContext,
          enabledPluginIds,
          attachmentsToSend,
          (status) => {
            if (!isActiveConversation()) return;
            setAgentRouteStatus(status);
            setChainProviderLabel(status.route === 'worker' ? status.provider ?? null : null);
            if (status.route !== 'local') setAgentStageStatus(null);
          },
          (stage) => {
            if (isActiveConversation()) setAgentStageStatus(stage);
          },
          undefined,
          controller.signal,
        );
      } finally {
        streamBuffer.flush();
      }
      latencyTracker.markComplete();
    } catch (cause) {
      if (isActiveConversation()) {
        const aborted = controller.signal.aborted || (cause instanceof Error && cause.name === 'AbortError');
        if (aborted) {
          // Stop keeps a partial answer readable; an empty placeholder is removed.
          if (!answer.content.trim()) {
            setMessages((current) => current.filter((message) => message.id !== answer.id));
          }
          setError(null);
        } else {
          if (attachmentsToSend.length) {
            setPendingAttachments((current) => [...attachmentsToSend, ...(current ?? [])].slice(0, 4));
          }
          const failureText = cause instanceof Error
            ? cause.message
            : 'AI সংযোগে সমস্যা হয়েছে। কিছুক্ষণ পর চেষ্টা করুন।';
          if (answer.content.trim()) {
            // A partial answer already streamed: keep the previous behaviour —
            // drop the bubble and surface the failure as a banner instead.
            setMessages((current) => current.filter((message) => message.id !== answer.id));
            setError(failureText);
          } else {
            // Nothing streamed yet (e.g. every chain stop failed): keep a visible
            // assistant bubble carrying the friendly retry text ("Badboy ব্যর্থ
            // হয়েছে। আবার চেষ্টা করুন।") instead of only a transient banner. The
            // finally block below still clears busy state, speaks this text on
            // voice turns, and restarts voice capture — so the next user message
            // or voice turn starts fresh and the conversation never gets stuck.
            answer = { ...answer, content: failureText };
            const failureAnswer = answer;
            setMessages((current) => current.map((message) => message.id === failureAnswer.id ? failureAnswer : message));
            setError(null);
          }
        }
      }
    } finally {
      const stillActive = isActiveConversation();
      if (stillActive) {
        setBusy(false);
        setChainProviderLabel(null);
      }
      releaseGeneration(controller);
      if (stillActive) {
        const aborted = controller.signal.aborted;
        if (voiceSessionActiveRef.current || voiceSessionAtEntry) {
          if (!aborted) {
            const speakForced = voiceSessionAtEntry && !suppressAutoSpeakForNextReplyRef.current;
            suppressAutoSpeakForNextReplyRef.current = false;
            await speakVoiceReply(answer.content, speakForced);
          } else {
            suppressAutoSpeakForNextReplyRef.current = false;
          }
          const activeMode = voiceSessionModeRef.current;
          if (activeMode && !voiceTurnFinalizingRef.current && shouldContinueVoiceSession(activeMode, settings.autoSubmitVoice)) await startVoiceCapture(activeMode);
        } else if (!aborted) {
          const autoSpeak = shouldAutoSpeakTextReply(
            settings.autoSpeakReplies,
            settings.voiceOutputEnabled,
            voiceSessionActiveRef.current,
            suppressAutoSpeakForNextReplyRef.current,
          );
          suppressAutoSpeakForNextReplyRef.current = false;
          if (autoSpeak) await speakReplyMessage(answer.id, answer.content);
        } else {
          suppressAutoSpeakForNextReplyRef.current = false;
        }
      }
    }
    return true;
  }, [attachmentBusy, awaitingSongName, busy, messages, pendingAttachments, releaseGeneration, resumeWakeWord, selectedLang, setError, setMessages, settings, speakReplyMessage, speakVoiceReply, startVoiceCapture]);

  sendMessageRef.current = sendMessage;

  const requestImprovement = useCallback(async () => {
    const lastUserMessage = [...messages].reverse().find((item) => item.role === 'user');
    if (!lastUserMessage || !settings.onlineAI || !settings.autoImprove || improving) return;
    setImproving(true);
    setError(null);
    let suggestion = '';
    try {
      await streamReply(
        `Based only on this user's current message, suggest one concise optional change to my communication style. Return only the suggestion in the language selected in settings (locale: ${settings.voiceLanguage}). User message: ${lastUserMessage.content}`,
        settings,
        (chunk) => { suggestion += chunk; },
      );
      if (!suggestion.trim()) throw new Error('কোনো পরামর্শ পাওয়া যায়নি।');
      Alert.alert(
        'ব্যক্তিত্বের পরামর্শ',
        suggestion.trim(),
        [
          { text: 'এখন নয়', style: 'cancel' },
          {
            text: 'অনুমতি দিয়ে যোগ করুন',
            onPress: () => updateSettings({
              personality: `${settings.personality.trim()}\n${suggestion.trim()}`.trim(),
            }),
          },
        ],
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'পরামর্শ পাওয়া যায়নি।');
    } finally {
      setImproving(false);
    }
  }, [improving, messages, settings, updateSettings]);

  const finishRecordedVoice = useCallback(async () => {
    if (!audioRecordingStartedRef.current || transcriptionInFlightRef.current) return;
    let resolveVoiceTurnFinalization = () => {};
    const voiceTurnFinalization = new Promise<void>((resolve) => {
      resolveVoiceTurnFinalization = resolve;
    });
    voiceTurnFinalizationRef.current = voiceTurnFinalization;
    const sessionEpoch = voiceSessionEpochRef.current;
    transcriptionInFlightRef.current = true;
    voiceTurnFinalizingRef.current = true;
    audioRecordingStartedRef.current = false;
    setTranscribing(true);
    let recordingUri: string | null = null;
    let turnSubmitted = false;
    let keepRecordingForRetry = false;

    try {
      if (audioRecorder.isRecording) await audioRecorder.stop();
      recordingUri = audioRecorder.uri;
      if (!recordingUri) throw new Error('অডিও রেকর্ডিং সম্পূর্ণ হয়নি। আবার চেষ্টা করুন।');
      // The user stopped (or a newer session started) while the recorder was
      // closing; discard this turn instead of transcribing it into their draft.
      if (voiceSessionEpochRef.current !== sessionEpoch) return;
      if (!speechDetectedRef.current && voiceSessionModeRef.current !== null) throw new Error('পর্যাপ্ত স্পষ্ট কণ্ঠ শনাক্ত হয়নি। মাইক্রোফোনের কাছে থেকে আবার বলুন।');

      if (!settings.voiceInputEnabled) {
        throw new Error('Settings থেকে Voice Input চালু করুন।');
      }
      if (!settings.voiceProcessingConsent) {
        throw new Error('ভয়েস ব্যবহারের জন্য Settings-এ Voice Consent সক্ষম করুন।');
      }

      // Forward the selected locale so Bangla keeps the Worker's Gemini-first
      // quality path; getTranscriptionLanguageCode leaves unsupported bases
      // (for example Cantonese `yue`) to provider auto-detection.
      let transcript: string;
      try {
        transcript = await transcribeRecordedAudio(recordingUri, selectedLang);
      } catch (cause) {
        // Keep the cache recording on provider/network failure so the user can
        // retry without recording the message again.
        keepRecordingForRetry = true;
        throw cause;
      }
      if (!transcript.trim()) throw new Error('কোনো কথা শনাক্ত করা যায়নি। আবার চেষ্টা করুন।');
      // A stop during the network transcription must not overwrite the
      // composer or auto-submit the stale transcript.
      if (voiceSessionEpochRef.current !== sessionEpoch) return;
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      setListening(false);
      setDraft(transcript);
      if (shouldAutoSubmitVoiceTranscript(settings.autoSubmitVoice, voiceSessionModeRef.current)) {
        turnSubmitted = await sendMessage(transcript);
      }
    } catch (cause) {
      // Stopped while the provider was working: keep the newer session's
      // error/draft state untouched and let finally discard the recording.
      if (voiceSessionEpochRef.current !== sessionEpoch) {
        keepRecordingForRetry = false;
        return;
      }
      const message =
        cause instanceof Error
          ? cause.message
          : 'ভয়েস সার্ভারে পাঠানো যায়নি। ইন্টারনেট পরীক্ষা করে আবার চেষ্টা করুন।';
      if (keepRecordingForRetry) {
        // Retryable transcription failures use the recording's own error state
        // so unrelated chat actions cannot hide the retry control.
        setVoiceRetryError(message);
      } else {
        setError(message);
      }
    } finally {
      try {
        if (recordingUri) {
          if (keepRecordingForRetry) {
            retainVoiceRecordingForRetry(recordingUri);
          } else {
            await FileSystem.deleteAsync(recordingUri, { idempotent: true }).catch(() => undefined);
          }
        }
        const stale = voiceSessionEpochRef.current !== sessionEpoch;
        if (!stale) {
          await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
          setListening(false);
        }
        setTranscribing(false);
        transcriptionInFlightRef.current = false;
        voiceTurnFinalizingRef.current = false;
        if (!stale) {
          const activeMode = voiceSessionModeRef.current;
          if (
            turnSubmitted &&
            activeMode &&
            voiceSessionActiveRef.current &&
            shouldContinueVoiceSession(activeMode, settings.autoSubmitVoice)
          ) {
            await startVoiceCapture(activeMode);
          } else {
            if (activeMode) setVoiceSession(null);
            // A completed turn that was not submitted (auto-submit off, busy, or a
            // transcription failure) must not leave the microphone open and overwrite
            // the draft. Return to wake-word standby instead.
            voiceSessionActiveRef.current = true;
            await resumeWakeWord();
          }
        }
      } finally {
        if (voiceTurnFinalizationRef.current === voiceTurnFinalization) {
          voiceTurnFinalizationRef.current = null;
        }
        resolveVoiceTurnFinalization();
      }
    }
  }, [audioRecorder, resumeWakeWord, retainVoiceRecordingForRetry, sendMessage, setVoiceSession, settings.autoSubmitVoice, settings.voiceInputEnabled, settings.voiceProcessingConsent, startVoiceCapture]);

  const retryVoiceTranscription = useCallback(async () => {
    // Consent/input can be revoked while a failed recording is still cached;
    // never re-send that audio after the owner turns voice off.
    if (!settings.voiceInputEnabled) {
      clearPendingVoiceRetry();
      setError('Settings থেকে Voice Input চালু করুন।');
      return;
    }
    if (!settings.voiceProcessingConsent) {
      clearPendingVoiceRetry();
      setError('ভয়েস ব্যবহারের জন্য Settings-এ Voice Consent সক্ষম করুন।');
      return;
    }
    const recordingUri = pendingVoiceRetryUriRef.current;
    if (!recordingUri || transcriptionInFlightRef.current) return;
    transcriptionInFlightRef.current = true;
    setTranscribing(true);
    setError(null);
    setVoiceRetryError(null);
    try {
      const transcript = await transcribeRecordedAudio(recordingUri, selectedLang);
      if (!transcript.trim()) throw new Error('কোনো কথা শনাক্ত করা যায়নি। আবার চেষ্টা করুন।');
      setDraft(transcript);
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      setListening(false);
      clearPendingVoiceRetry();
    } catch (cause) {
      setVoiceRetryError(
        cause instanceof Error
          ? cause.message
          : 'ভয়েস আবার পাঠানো যায়নি। ইন্টারনেট পরীক্ষা করে আবার চেষ্টা করুন।',
      );
    } finally {
      setTranscribing(false);
      transcriptionInFlightRef.current = false;
    }
  }, [clearPendingVoiceRetry, selectedLang, settings.voiceInputEnabled, settings.voiceProcessingConsent]);

  useEffect(() => {
    if (!updateVoiceRecordingLifecycle(
      Platform.OS === 'web', audioRecordingStartedRef.current, transcriptionInFlightRef.current,
      audioRecorderState.isRecording, lastVoiceActivityAtRef, Date.now(), finishRecordedVoice,
    )) return;
    const meter = audioRecorderState.metering;
    if (typeof meter !== 'number' || !Number.isFinite(meter)) return;

    const now = Date.now();
    if (isVoiceActivityFrame(meter)) {
      if (speechDetectedRef.current) {
        if (wakeFollowupTimerRef.current) {
          clearTimeout(wakeFollowupTimerRef.current);
          wakeFollowupTimerRef.current = null;
        }
        lastVoiceActivityAtRef.current = now;
      } else {
        const activityWindow = updateVoiceActivityWindow(
          meter,
          now,
          voiceActivityFramesRef.current,
          voiceActivityWindowStartedAtRef.current,
        );
        voiceActivityFramesRef.current = activityWindow.frameCount;
        voiceActivityWindowStartedAtRef.current = activityWindow.startedAt;
        if (activityWindow.confirmed) {
          if (wakeFollowupTimerRef.current) {
            clearTimeout(wakeFollowupTimerRef.current);
            wakeFollowupTimerRef.current = null;
          }
          speechDetectedRef.current = true;
          lastVoiceActivityAtRef.current = now;
        }
      }
      return;
    }
    // updateVoiceActivityWindow resets pre-speech confirmation on every silent frame.
    if (shouldStopVoiceRecordingForSilence(
      meter,
      speechDetectedRef.current,
      lastVoiceActivityAtRef.current,
      now,
    )) {
      void finishRecordedVoice();
    }
  }, [audioRecorderState.isRecording, audioRecorderState.metering, finishRecordedVoice]);

  useEffect(() => {
    return () => {
      if (wakeFollowupTimerRef.current) {
        clearTimeout(wakeFollowupTimerRef.current);
        wakeFollowupTimerRef.current = null;
      }
      if (forceRecordedRetryTimerRef.current) {
        clearTimeout(forceRecordedRetryTimerRef.current);
        forceRecordedRetryTimerRef.current = null;
      }
      forceRecordedVoiceRef.current = false;
      // Unmount invalidates any in-flight capture/permission continuation.
      voiceSessionEpochRef.current += 1;
      voiceCaptureStartingRef.current = false;
      voiceSessionModeRef.current = null;
      voiceSessionActiveRef.current = false;
      if (!audioRecordingStartedRef.current) return;
      audioRecordingStartedRef.current = false;
        void audioRecorder
        .stop()
        .then(() => {
          const recordingUri = audioRecorder.uri;
          if (recordingUri) {
            return FileSystem.deleteAsync(recordingUri, { idempotent: true });
          }
          return undefined;
        })
        .catch(() => undefined);
    };
  }, [audioRecorder]);

  useEffect(() => () => {
    releasePendingVoiceRetryFile();
  }, [releasePendingVoiceRetryFile]);

  useEffect(() => {
    // Withdrawing voice consent (or disabling voice input) must discard any
    // cached failed recording instead of keeping it available for resend.
    if (settings.voiceInputEnabled && settings.voiceProcessingConsent) return;
    clearPendingVoiceRetry();
    if (voiceCaptureStartingRef.current || transcriptionInFlightRef.current) {
      // Invalidate queued starts and any in-flight transcription so they cannot
      // open the microphone, update the UI, or resume a session after consent ends.
      voiceSessionEpochRef.current += 1;
      voiceCaptureStartingRef.current = false;
      setVoiceSession(null);
      // The cancelled transcription's stale finally block skips its own UI and
      // audio cleanup, so release listening state and recording audio mode here.
      // The epoch guard keeps that late completion from touching a newer session.
      setListening(false);
      void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    }
  }, [clearPendingVoiceRetry, setVoiceSession, settings.voiceInputEnabled, settings.voiceProcessingConsent]);

  useEffect(() => {
    // Release the web MediaRecorder microphone on unmount; the 30s cap would
    // otherwise keep it open after the screen is gone.
    return () => {
      stopDictationRef.current?.();
      stopDictationRef.current = null;
    };
  }, []);

  const stopActiveVoiceSession = useCallback(async () => {
    // Single authoritative stop path: invalidate all delayed capture/restart
    // work BEFORE teardown so nothing can reopen the microphone or revive the
    // session after the user pressed stop.
    voiceSessionEpochRef.current += 1;
    voiceCaptureStartingRef.current = false;
    // Sync the bubble immediately: the stop path below awaits recorder/audio
    // teardown, and without this the widget keeps showing শুনছি…/বলছি… until
    // state-driven effects eventually settle.
    if (Platform.OS === 'android') {
      void setFloatingAssistantStatus('Badboy প্রস্তুত').catch(() => undefined);
    }
    setVoiceSession(null);
    setVoiceStandbyOffline(true);
    voiceSessionActiveRef.current = false;
    if (busy) suppressAutoSpeakForNextReplyRef.current = true;
    stopSpeaking();
    speakingOwnerRef.current = null;
    setSpeakingMessageId(null);
    setSpeakingText('');
    stopDictationRef.current?.();
    stopDictationRef.current = null;

    if (audioRecordingStartedRef.current) {
      await finishRecordedVoice();
    }
    setListening(false);
    await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    // Closing the conversation must leave the low-power Hey Badboy listener
    // available so the user can reactivate the floating voice experience.
    voiceSessionActiveRef.current = true;
    await resumeWakeWord();
  }, [busy, finishRecordedVoice, resumeWakeWord, setVoiceSession]);

  const toggleVoice = useCallback(async () => {
    if (!settings.voiceInputEnabled) {
      setError('Settings থেকে Voice Input চালু করুন।');
      return;
    }
    if (!settings.voiceProcessingConsent) {
      setError('ভয়েস ব্যবহারের জন্য Settings-এ Voice Consent সক্ষম করুন।');
      return;
    }

    if (voiceSessionModeRef.current === 'manual' && (!listening || transcribing)) {
      await stopActiveVoiceSession();
      return;
    }

    if (listening) {
      if (voiceSessionModeRef.current === 'manual') {
        setVoiceSession(null);
        voiceSessionActiveRef.current = false;
      }
      if (Platform.OS !== 'web' && audioRecordingStartedRef.current) {
        try {
          await audioRecorder.stop();
          await finishRecordedVoice();
        } catch (cause) {
          audioRecordingStartedRef.current = false;
          setListening(false);
          await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
          setError(cause instanceof Error ? cause.message : 'অডিও রেকর্ডিং বন্ধ করা যায়নি।');
        }
      } else {
        stopDictationRef.current?.();
        stopDictationRef.current = null;
        setListening(false);
      }
      return;
    }

    if (Platform.OS !== 'web') {
      try {
        const requestedMode = voiceSessionModeRef.current ?? 'manual';
        setVoiceSession(requestedMode);
        await startVoiceCapture(requestedMode);
      } catch (cause) {
        audioRecordingStartedRef.current = false;
            setListening(false);
        await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
        setError(
          cause instanceof Error
            ? cause.message
            : 'মাইক্রোফোন চালু করা যায়নি। অনুমতি ও ডিভাইস সেটিংস পরীক্ষা করুন।',
        );
        // Wake detection already handed off microphone ownership. If recorder
        // startup fails, restore wake listening unless the user has pressed Stop.
        if (voiceSessionActiveRef.current) await resumeWakeWord();
      }
      return;
    }

    if (!isDictationAvailable()) {
      const fallback = resolveBrowserVoiceFallback(
        Platform.OS,
        isBrowserRecordingSupported(),
      );
      // The MediaRecorder fallback is web-only. On a native device without a
      // working SpeechRecognizer there is no browser microphone API to use, so
      // keep the original native error instead of suggesting Chrome/Edge.
      if (fallback === 'unsupported-device') {
        setError('এই ডিভাইসে Speech Recognition সমর্থিত নয়।');
        return;
      }
      if (fallback === 'unsupported-browser') {
        setError('এই ব্রাউজারে ভয়েস ইনপুট সমর্থিত নয়। Chrome/Edge ব্যবহার করুন অথবা লেখা লিখুন।');
        return;
      }

      // Firefox has MediaRecorder but no SpeechRecognition. Record a short clip
      // and reuse the existing Worker transcription endpoint instead of
      // dropping voice input on that browser.
      setError(null);
      setListening(true);
      setWakeDetected(false);
      const base = draft;
      const recording = startBrowserRecording();
      stopDictationRef.current = () => recording.stop();
      void recording.result
        .then(async ({ blob, mimeType }) => {
          assertBrowserRecordingSize(blob.size);
          const transcript = await transcribeAudio(
            await blobToBase64(blob),
            resolveBrowserRecordingFormat(mimeType),
            selectedLang,
          );
          assertBrowserTranscript(transcript);
          const combined = base ? `${base} ${transcript}`.trim() : transcript.trim();
          setDraft(combined.slice(0, 4000));
        })
        .catch((cause) => {
          setError(cause instanceof Error ? cause.message : 'ভয়েস লেখা তৈরি করা যায়নি। আবার চেষ্টা করুন।');
        })
        .finally(() => {
          setListening(false);
          stopDictationRef.current = null;
        });
      return;
    }

    // Web Speech API asks for microphone access when recognition starts.
    setError(null);
    setListening(true);
    setWakeDetected(false);
    const base = draft;
    stopDictationRef.current = dictateOnce({
      lang: selectedLang,
      onTranscript: (text) => {
        const combined = base ? `${base} ${text}`.trim() : text.trim();
        setDraft(combined.slice(0, 4000));
      },
      onWakeWordDetected: () => setWakeDetected(true),
      onError: (errType) => setError(getVoiceErrorMessage(errType)),
      onDone: () => {
        setListening(false);
        stopDictationRef.current = null;
      },
    });
  }, [
    audioRecorder,
    draft,
    finishRecordedVoice,
    listening,
    selectedLang,
    settings.voiceProcessingConsent,
    settings.voiceInputEnabled,
    resumeWakeWord,
    setVoiceSession,
    startVoiceCapture,
    stopActiveVoiceSession,
  ]);

  useEffect(() => {
    const subscription = subscribeToFloatingAssistantStop(() => {
      // Bubble/notification Stop ends the foreground listening loop too; it
      // must not immediately auto-restart until the mode/setting changes.
      foregroundListeningSuppressedRef.current = true;
      foregroundLoopOwnedRef.current = false;
      void stopActiveVoiceSession();
    });
    return () => subscription.remove();
  }, [stopActiveVoiceSession]);

  const startLiveVoiceConversation = useCallback(async () => {
    // The live-voice start button must never stop/restart an existing session.
    if (Platform.OS === 'web') {
      setError('Live Voice Conversation বর্তমানে Android অ্যাপে উপলভ্য।');
      return;
    }
    if (!settings.voiceOutputEnabled) {
      setError('Live Voice Conversation চালাতে Settings থেকে Voice Output চালু করুন।');
      return;
    }
    if (voiceSessionModeRef.current !== null || listening || transcribing) return;
    setVoiceSession('live');
    setWakeDetected(false);
    await toggleVoice();
  }, [listening, settings.voiceOutputEnabled, setVoiceSession, toggleVoice, transcribing]);

  const stopLiveVoiceConversation = useCallback(async () => {
    // Phone-off/active live button always stops; it never toggles into a new
    // session even if the UI briefly lagged behind the ref state.
    foregroundListeningSuppressedRef.current = true;
    foregroundLoopOwnedRef.current = false;
    await stopActiveVoiceSession();
  }, [stopActiveVoiceSession]);

  // Phase 3 foreground listening loop: only while the app is foreground, the
  // Jarvis mode is `listening`, and Settings > Jarvis listening mode is on.
  // Starts the existing Live Voice Conversation loop, stops it when the
  // mode/setting/foreground condition ends, and stays stopped after an
  // explicit bubble/composer stop until the mode or setting changes.
  const foregroundLoopEnabled =
    appActive &&
    shouldKeepForegroundListeningLoop({
      foregroundListeningEnabled: settings.jarvisForegroundListening === true,
      mode: jarvisMode,
    });
  const foregroundLoopWanted =
    foregroundLoopEnabled &&
    Platform.OS !== 'web' &&
    settings.voiceInputEnabled &&
    settings.voiceProcessingConsent &&
    settings.voiceOutputEnabled;
  const previousForegroundLoopEnabledRef = useRef(false);
  useEffect(() => {
    if (previousForegroundLoopEnabledRef.current === foregroundLoopEnabled) return;
    previousForegroundLoopEnabledRef.current = foregroundLoopEnabled;
    // A mode/setting/foreground transition clears an earlier manual stop.
    foregroundListeningSuppressedRef.current = false;
    const wasOwned = foregroundLoopOwnedRef.current;
    foregroundLoopOwnedRef.current = false;
    if (!foregroundLoopEnabled && wasOwned && voiceSessionModeRef.current === 'live') {
      void stopActiveVoiceSession();
    }
  }, [foregroundLoopEnabled, stopActiveVoiceSession]);
  useEffect(() => {
    if (foregroundLoopWanted) return;
    if (foregroundLoopOwnedRef.current && voiceSessionModeRef.current === 'live') {
      foregroundLoopOwnedRef.current = false;
      void stopActiveVoiceSession();
    }
  }, [foregroundLoopWanted, stopActiveVoiceSession]);
  useEffect(() => {
    if (!foregroundLoopWanted || foregroundListeningSuppressedRef.current) return;
    if (foregroundLoopOwnedRef.current) return;
    if (voiceSessionModeRef.current !== null || listening || transcribing || busy) return;
    foregroundLoopOwnedRef.current = true;
    void startLiveVoiceConversation();
  }, [foregroundLoopWanted, listening, transcribing, busy, startLiveVoiceConversation]);

  // Phase 3 bubble mic button: badboyai://jarvis?action=listen lands here
  // (forwarded by app/jarvis.tsx). Interrupt any TTS playback (tap-bubble
  // barge-in) and start listening immediately; clear the param so a later
  // remount does not reopen the microphone unasked.
  const bubbleListenHandledRef = useRef(false);
  const bubbleAction = Array.isArray(routeParams.action) ? routeParams.action[0] : routeParams.action;
  useEffect(() => {
    if (bubbleAction !== 'listen' || bubbleListenHandledRef.current) return;
    bubbleListenHandledRef.current = true;
    clearJarvisAlertSpeechQueue();
    stopCurrentSpeechPlayback();
    void startLiveVoiceConversation();
    void Promise.resolve()
      .then(() => router.replace('/(tabs)' as never))
      .catch(() => undefined);
  }, [bubbleAction, router, startLiveVoiceConversation, stopCurrentSpeechPlayback]);

  // Android foreground microphone service is started only after voice consent and permission.
  const wakeHandoffRef = useRef(false);
  const toggleVoiceRef = useRef(toggleVoice);
  useEffect(() => { toggleVoiceRef.current = toggleVoice; }, [toggleVoice]);
  useEffect(() => {
    if (Platform.OS !== 'android') {
      wakeWordAllowedRef.current = false;
      setWakeWordReady(false);
      return;
    }
    if (!settings.voiceProcessingConsent || !settings.wakeWordEnabled || !settings.voiceInputEnabled) {
      wakeWordAllowedRef.current = false;
      setWakeWordReady(false);
      // Invalidate any start that is still waiting on a permission prompt and
      // queue a stop behind it so a disabled setting cannot open the listener.
      wakeWordLifecycle.invalidate();
      void wakeWordLifecycle.enqueueStop().catch(() => undefined);
      return;
    }
    const generation = wakeWordLifecycle.activate();
    let active = true;
    wakeWordAllowedRef.current = true;
    setWakeWordReady(false);
    const subscription = subscribeToWakeWord((wakeEvent) => {
      if (!active || wakeHandoffRef.current) return;
      // Phase 3 barge-in: a wake phrase during TTS may interrupt playback
      // and fall through to the normal wake handoff (start listening).
      // decideBargeIn keeps the echo guards: REAL measured mic onset
      // (native energy/voice-band, JS VAD/metring below) is required,
      // confidence threshold and a cooldown since the last barge-in; never
      // while the user Recording/Meeting Mode setting is on (no OS call
      // detection on this stack; ordinary voice sessions do not block).
      const nowMs = Date.now();
      const speechOnset = hasRealSpeechOnset({
        wakeEventOnset: wakeEvent?.speechOnset ?? null,
        wakeEnergyDb: wakeEvent?.energyDb ?? null,
        speechDetected: voiceSessionModeRef.current !== null && speechDetectedRef.current,
        lastVoiceActivityAtMs: lastVoiceActivityAtRef.current,
        meteringActive:
          audioRecordingStartedRef.current &&
          audioRecorderStateRef.current.isRecording &&
          isVoiceActivityFrame(audioRecorderStateRef.current.metering),
        nowMs,
      });
      const bargeIn = decideBargeIn({
        bargeInEnabled: settings.jarvisBargeIn !== false,
        playbackActive: isSpeechActive(),
        // Explicit user-controlled recording/meeting flag only; an ordinary
        // voice session is not a recording/meeting (no OS call detection).
        recordingOrMeeting: settings.jarvisRecordingMode === true,
        speechOnset,
        confidence: wakeEvent?.confidence ?? null,
        nowMs,
        lastBargeInMs: lastBargeInRef.current,
      });
      if (bargeIn.action === 'stop-and-listen') {
        lastBargeInRef.current = Date.now();
        // Pending queued alert speech must never fire over the new session.
        clearJarvisAlertSpeechQueue();
        stopCurrentSpeechPlayback();
      } else if (isSpeechActive()) {
        // A detection that raced with TTS start must never launch recognition
        // over playback. The native service stops itself when it triggers, so
        // queue a re-arm now: the native playback gate keeps inference paused
        // until TTS finishes and its echo cooldown elapses.
        wakeHandoffRef.current = true;
        void wakeWordLifecycle.enqueueStop()
          .then(() => (active ? startWakeWordIfPermitted() : undefined))
          .catch(() => undefined)
          .finally(() => { wakeHandoffRef.current = false; });
        return;
      }
      wakeHandoffRef.current = true;
      setVoiceSession('wake');
      const handoffEpoch = voiceSessionEpochRef.current;
      setWakeDetected(true);
      // Gemini-style: a wake detection always tries to restore the floating
      // bubble so the user can see and talk to Badboy without opening the
      // app first. showFloatingAssistant fails closed (and is caught here)
      // when the Display-over-other-apps permission was never granted, in
      // which case the voice turn simply continues without the bubble.
      void showFloatingAssistant().catch(() => undefined);
      void wakeWordLifecycle.enqueueStop()
        .then(() => {
          if (!active) return undefined;
          // A user stop during the handoff bumped the epoch and cleared the
          // mode; never let the queued wake start turn into a manual/live
          // capture behind their back.
          if (voiceSessionEpochRef.current !== handoffEpoch || voiceSessionModeRef.current !== 'wake') return undefined;
          return toggleVoiceRef.current();
        })
        .catch((cause) => {
          if (active && voiceSessionEpochRef.current === handoffEpoch) {
            setError(cause instanceof Error ? cause.message : 'Hey Badboy থেকে Voice Mode চালু করা যায়নি।');
          }
        })
        .finally(() => {
          setTimeout(() => { wakeHandoffRef.current = false; }, 1800);
        });
    });
    // Below API 26 the offline wake-word listener can never start; that is an
    // expected platform limitation (explained in Voice settings), not a chat
    // error, so it must not raise the red banner over the chat screen.
    const isUnsupportedWakeWordPlatform = (message?: string | null) =>
      !!message && message.includes('Android 8 (API 26) or newer');
    const statusSubscription = subscribeToWakeWordStatus((status) => {
      if (!active) return;
      if (status.state === 'listening') {
        setWakeWordReady(true);
        return;
      }
      if (status.state === 'error') {
        wakeWordAllowedRef.current = false;
        setWakeWordReady(false);
        if (!isUnsupportedWakeWordPlatform(status.message)) {
          setError(status.message ?? 'Hey Badboy-এর wake listener বন্ধ হয়ে গেছে।');
        }
        return;
      }
      if (status.state === 'stopped' && voiceSessionModeRef.current === null && !wakeHandoffRef.current) {
        setWakeWordReady(false);
      }
    });
    const startWakeWordIfPermitted = (): Promise<void> => {
      return wakeWordLifecycle.start(generation, ensureVoiceMicrophonePermission)
        .then((outcome) => {
          if (!active) return;
          if (outcome.status === 'skipped') {
            if (outcome.reason === 'permission-denied') {
              wakeWordAllowedRef.current = false;
              setWakeWordReady(false);
            }
            return;
          }
          const status = outcome.value;
          if (status.state === 'listening') setWakeWordReady(true);
          if (status.state === 'starting' || status.state === 'stopped') setWakeWordReady(false);
          if (status.state === 'error') {
            wakeWordAllowedRef.current = false;
            setWakeWordReady(false);
            if (!isUnsupportedWakeWordPlatform(status.message)) {
              setError(status.message ?? 'Hey Badboy চালু করা যায়নি।');
            }
          }
        })
        .catch((cause) => {
          // A stale effect's rejection is filtered by the lifecycle generation;
          // never let it clear the newer effect's wake-word state.
          if (!active || !wakeWordLifecycle.isCurrent(generation)) return;
          wakeWordAllowedRef.current = false;
          setWakeWordReady(false);
          if (!isUnsupportedWakeWordPlatform(cause instanceof Error ? cause.message : null)) {
            setError(cause instanceof Error ? cause.message : 'Hey Badboy চালু করা যায়নি।');
          }
        });
    };
    const syncWakeWordDisabledFromNativeStop = () => {
      wakeWordAllowedRef.current = false;
      wakeWordLifecycle.invalidate();
      setWakeWordReady(false);
      updateSettings({ wakeWordEnabled: false });
    };
    // First mount must honor a notification Mic Exit that happened while
    // this screen was not alive to hear the terminal-status event: read
    // the native latch BEFORE any auto-start, because native start clears
    // it. Only the explicit Settings toggle-on clears the latch (see
    // SettingsVoiceSection), after which this check passes normally.
    void (async () => {
      try {
        const status = await getOfflineWakeWordStatus();
        if (!active || !wakeWordLifecycle.isCurrent(generation)) return;
        if (status.userStoppedWake) {
          if (voiceSessionModeRef.current === null && !wakeHandoffRef.current) {
            syncWakeWordDisabledFromNativeStop();
          }
          return;
        }
      } catch {
        if (!active || !wakeWordLifecycle.isCurrent(generation)) return;
      }
      await startWakeWordIfPermitted();
    })();
    // The notification "Exit" (Mic) handler stops the native listener without
    // touching the persisted JS setting. Mirror that explicit stop while the
    // app is alive so the foreground handler cannot immediately restart capture.
    // Only an explicit user stop (userStoppedWake) disables the setting: a
    // transient stopped status from missing microphone permission must leave
    // wakeWordEnabled on so granting permission later resumes standby.
    const terminalStatusSubscription = subscribeToTerminalStatus((status) => {
      if (!active || voiceSessionModeRef.current !== null || wakeHandoffRef.current) return;
      if (status.wakeWordRunning || !status.userStoppedWake) return;
      syncWakeWordDisabledFromNativeStop();
    });
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (
        state !== 'active' ||
        !active ||
        voiceSessionModeRef.current !== null ||
        voiceSessionActiveRef.current ||
        wakeHandoffRef.current ||
        wakeResumePromiseRef.current
      ) return;
      const canContinue = () =>
        active &&
        voiceSessionModeRef.current === null &&
        !voiceSessionActiveRef.current &&
        !wakeHandoffRef.current &&
        !wakeResumePromiseRef.current;
      void getOfflineWakeWordStatus()
        .then((status) => {
          if (!canContinue()) return;
          // Only the explicit notification Mic Exit / Stop All (userStoppedWake)
          // disables the persisted setting. A stopped state caused by missing
          // microphone permission must stay resumable after the user grants it.
          if (status.userStoppedWake) {
            syncWakeWordDisabledFromNativeStop();
            return;
          }
          if (status.state === 'listening') {
            setWakeWordReady(true);
            return;
          }
          // Re-check runtime permissions and restore standby capture after Android Settings/app resume.
          wakeWordAllowedRef.current = true;
          void startWakeWordIfPermitted();
        })
        .catch(() => {
          if (!canContinue()) return;
          wakeWordAllowedRef.current = true;
          void startWakeWordIfPermitted();
        });
    });
    return () => {
      active = false;
      wakeWordAllowedRef.current = false;
      appStateSubscription.remove();
      terminalStatusSubscription.remove();
      subscription.remove();
      statusSubscription.remove();
      // Detach only, never stop: the wake service lifetime follows the
      // wakeWordEnabled setting (the disabled branch above still stops it),
      // not this screen's mount state. Stopping on unmount killed
      // background wake listening whenever the app was swiped away. The
      // native service is START_STICKY and restarts itself from
      // onTaskRemoved; a re-mounted effect re-activates and re-checks status.
      wakeWordLifecycle.detach(generation);
    };
  }, [ensureVoiceMicrophonePermission, settings.floatingAssistantEnabled, settings.jarvisBargeIn, settings.jarvisRecordingMode, settings.voiceProcessingConsent, settings.wakeWordEnabled, settings.voiceInputEnabled, setVoiceSession, updateSettings, wakeWordLifecycle]);

  const captureCurrentScreen = useCallback(async (delayMs = 0) => {
    if (Platform.OS === 'android' && !isScreenAwarenessEnabled()) {
      Alert.alert(
        'Screen Awareness চালু নেই',
        'স্ক্রিনের লেখা পড়তে Android Accessibility settings থেকে “Badboy Screen Reader” চালু করুন।',
        [
          {
            text: 'Settings খুলুন',
            onPress: () => {
              void openScreenAwarenessSettings().catch((cause) => {
                setError(cause instanceof Error ? cause.message : 'Accessibility Settings খোলা যায়নি।');
              });
            },
          },
          { text: 'বাতিল', style: 'cancel' },
        ],
      );
      return;
    }
    if (delayMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }
    try {
      const visibleText = await readVisibleScreenText();
      // Single live snapshot (not chronological captures): keep its first lines.
      if (!applyScreenContextDraft(visibleText, 'head')) {
        throw new Error('এই স্ক্রিনে পড়ার মতো লেখা পাওয়া যায়নি।');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Screen context পড়া যায়নি। Android Accessibility permission পরীক্ষা করো।');
    }
  }, [applyScreenContextDraft]);

  const startNewChat = () => {
    // Nothing to discard: clear the composer without a misleading confirmation.
    if (!messages.length) {
      setDraft('');
      setError(null);
      return;
    }
    setDrawerModal('newChat');
  };


  const shareConversation = async () => {
    if (busy) {
      setError('উত্তর শেষ হলে চ্যাট শেয়ার করা যাবে।');
      return;
    }
    if (!messages.length) {
      setError('শেয়ার করার মতো কোনো চ্যাট নেই।');
      return;
    }
    const transcript = buildConversationTranscript(messages);
    try {
      await Share.share({ message: transcript, title: 'Badboy AI চ্যাট' });
    } catch {
      setError('চ্যাট শেয়ার করা যায়নি।');
    }
  };

  const stopGeneration = () => {
    const controller = activeGenerationRef.current;
    if (controller && !controller.signal.aborted) controller.abort();
  };

  const resetConversationGeneration = useCallback(() => {
    // Abort the active stream and release its lock immediately; the epoch bump
    // makes the old generation's late catch/finally harmless.
    conversationEpochRef.current += 1;
    const controller = activeGenerationRef.current;
    activeGenerationRef.current = null;
    generationBusyRef.current = false;
    setBusy(false);
    setChainProviderLabel(null);
    setAgentRouteStatus(null);
    setAgentStageStatus(null);
    if (controller && !controller.signal.aborted) controller.abort();
  }, [conversationEpochRef]);

  // Settings clears history through AssistantProvider.clearChat. Register the
  // same reset locally so that clear aborts this screen's stream as well.
  useEffect(() => registerConversationResetHandler(() => {
    const controller = activeGenerationRef.current;
    activeGenerationRef.current = null;
    generationBusyRef.current = false;
    setBusy(false);
    setChainProviderLabel(null);
    setAgentRouteStatus(null);
    setAgentStageStatus(null);
    if (controller && !controller.signal.aborted) controller.abort();
  }), [registerConversationResetHandler]);

  const chooseAiStyle = () => {
    const styles = [
      { label: 'বন্ধুসুলভ', value: 'Warm, friendly, thoughtful, clear, practical. Always reply in Bangla (Bengali) unless the user asks otherwise.' },
      { label: 'পেশাদার', value: 'Professional, precise, respectful, structured, and practical. Always reply in Bangla (Bengali) unless the user asks otherwise.' },
      { label: 'মজার / Funny', value: 'Light-hearted, witty, playful but respectful. Use humor when appropriate, never at the user’s expense. Reply in Bangla (Bengali) unless asked otherwise.' },
      { label: 'Jarvis / Sci-fi', value: 'A polished futuristic personal assistant: calm, concise, proactive, technically clear, with a subtle sci-fi tone. Never pretend to have performed actions. Reply in Bangla (Bengali) unless asked otherwise.' },
      { label: 'শিক্ষক', value: 'Patient teacher: explain step by step in simple language, use examples, check assumptions, and avoid unnecessary jargon. Reply in Bangla (Bengali) unless asked otherwise.' },
      { label: 'সৃজনশীল লেখক', value: 'Creative writing partner skilled at fiction, sci-fi, stories, poetry, dialogue, scripts, and brainstorming. Match the requested genre and tone. Reply in Bangla (Bengali) unless asked otherwise.' },
      { label: 'সংক্ষিপ্ত উত্তর', value: 'Be concise and direct. Start with the answer, then only essential details. Reply in Bangla (Bengali) unless asked otherwise.' },
      { label: 'বিস্তারিত উত্তর', value: 'Give thorough, well-organized explanations with examples and practical steps. Avoid repeating yourself. Reply in Bangla (Bengali) unless asked otherwise.' },
    ];
    Alert.alert('AI ব্যক্তিত্ব ও উত্তর-স্টাইল', 'একটি স্টাইল বেছে নিন। এটি আপনার AI-এর নির্দেশনা বদলাবে।', [
      ...styles.map((item) => ({ text: item.label, onPress: () => updateSettings({ personality: item.value }) })),
      { text: 'বাতিল', style: 'cancel' },
    ]);
  };

  const showCreativeOptions = () => {
    const prompts = [
      { label: 'কল্পবিজ্ঞান গল্প', prompt: 'আমার জন্য একটি মৌলিক কল্পবিজ্ঞান গল্প লেখো। চরিত্র, জগৎ, দ্বন্দ্ব ও চমকপ্রদ সমাপ্তি তৈরি করো।' },
      { label: 'ছোট গল্প', prompt: 'একটি আকর্ষণীয় মৌলিক বাংলা ছোট গল্প লেখো, শক্তিশালী শুরু ও সুন্দর সমাপ্তিসহ।' },
      { label: 'কবিতা', prompt: 'আমার জন্য একটি মৌলিক বাংলা কবিতা লেখো; বিষয় ও আবেগ সুন্দরভাবে ফুটিয়ে তোলো।' },
      { label: 'ভিডিও স্ক্রিপ্ট', prompt: 'একটি আকর্ষণীয় বাংলা ভিডিও স্ক্রিপ্ট লেখো—হুক, মূল অংশ ও সমাপ্তিসহ।' },
      { label: 'আইডিয়া / Brainstorm', prompt: 'আমার বিষয়ের জন্য কয়েকটি নতুন, বাস্তবসম্মত ও সৃজনশীল আইডিয়া দাও এবং সেরা আইডিয়াটি কেন ভালো তা বলো।' },
    ];
    Alert.alert('সৃজনশীল লেখা', 'কোন ধরনের লেখা শুরু করবেন?', [
      ...prompts.map((item) => ({ text: item.label, onPress: () => setDraft(item.prompt) })),
      { text: 'বাতিল', style: 'cancel' },
    ]);
  };

  const showChatOptions = () => {
    setDrawerModal('options');
  };


  const regenerateAnswer = useCallback(async (message: ChatMessage) => {
    if (busy || generationBusyRef.current || !settings.onlineAI) {
      setError(!settings.onlineAI ? 'আবার উত্তর পেতে অনলাইন AI চালু করুন।' : 'আগের উত্তর শেষ হলে আবার চেষ্টা করুন।');
      return;
    }
    const index = messages.findIndex((item) => item.id === message.id);
    if (index < 0) {
      setError('উত্তরটি খুঁজে পাওয়া যায়নি।');
      return;
    }
    const previousUser = [...messages.slice(0, index)].reverse().find((item) => item.role === 'user');
    if (!previousUser) {
      setError('এই উত্তরের আগের প্রশ্নটি পাওয়া যায়নি।');
      return;
    }
    const originalMessages = messages;
    const runRegenerate = async () => {
      if (busy || generationBusyRef.current) {
        setError('আগের উত্তর শেষ হলে আবার চেষ্টা করুন।');
        return;
      }
      const controller = new AbortController();
      const generationEpoch = conversationEpochRef.current;
      const isActiveConversation = () => conversationEpochRef.current === generationEpoch;
      generationBusyRef.current = true;
      activeGenerationRef.current = controller;
      const voiceSessionAtEntry = voiceSessionActiveRef.current;
      let replacement = newMessage('assistant');
      // Keep the previous answer in state (and therefore in the debounced
      // persistence) until the first real chunk arrives. If the page reloads
      // while the new answer is still empty, the old answer comes back instead
      // of a blank one.
      let replacementStarted = false;
      setBusy(true);
      setChainProviderLabel(null);
      setError(null);
      setAgentRouteStatus(null);
      setAgentStageStatus(null);
      try {
        const streamBuffer = createStreamChunkBuffer(
          (chunk) => {
            replacement = { ...replacement, content: replacement.content + chunk };
            const snapshot = replacement;
            const firstChunk = !replacementStarted;
            // Leading whitespace/newlines are part of the final answer, but a
            // reload while only whitespace has arrived must still restore the
            // old transcript instead of a blank answer.
            if (firstChunk && !snapshot.content.trim()) return;
            if (firstChunk) replacementStarted = true;
            setMessages((current) => {
              if (!isActiveConversation()) return current;
              if (firstChunk) {
                // Swap the old answer out only once the replacement has text;
                // a reload before this point must restore the old transcript.
                const targetIndex = current.findIndex((item) => item.id === message.id);
                if (targetIndex < 0) return current;
                return [...current.slice(0, targetIndex), snapshot];
              }
              return current.map((item) => item.id === snapshot.id ? snapshot : item);
            });
          },
          requestAnimationFrame,
          cancelAnimationFrame,
        );
        try {
          await streamAgenticReply(
            previousUser.content,
            settings,
            originalMessages.slice(0, index).slice(-8).map(({ role, content }) => ({ role, content })),
            streamBuffer.push,
            '',
            settings.developerMode ? getDeveloperModeSkillContext() : '',
            await loadEnabledPluginIds().catch(() => []),
            previousUser.attachments ?? [],
            (status) => {
              if (!isActiveConversation()) return;
              setAgentRouteStatus(status);
              setChainProviderLabel(status.route === 'worker' ? status.provider ?? null : null);
              if (status.route !== 'local') setAgentStageStatus(null);
            },
            (stage) => {
              if (isActiveConversation()) setAgentStageStatus(stage);
            },
            undefined,
            controller.signal,
          );
        } finally {
          streamBuffer.flush();
        }
      } catch (cause) {
        if (isActiveConversation()) {
          const aborted = controller.signal.aborted || (cause instanceof Error && cause.name === 'AbortError');
          const replacementIsPresent = (current: ChatMessage[]) =>
            current.some((item) => item.id === replacement.id);
          if (aborted) {
            // A clear may have replaced the transcript without bumping this
            // generation's epoch; only restore when our placeholder is still
            // there.
            if (replacementStarted && !replacement.content.trim()) {
              setMessages((current) => isActiveConversation() && replacementIsPresent(current) ? originalMessages : current);
            }
            setError(null);
          } else {
            if (replacementStarted) {
              setMessages((current) => isActiveConversation() && replacementIsPresent(current) ? originalMessages : current);
            }
            setError(cause instanceof Error ? cause.message : 'নতুন উত্তর পাওয়া যায়নি।');
          }
        }
      } finally {
        const stillActive = isActiveConversation();
        if (stillActive) {
          setBusy(false);
          setChainProviderLabel(null);
        }
        releaseGeneration(controller);
        if (stillActive && !controller.signal.aborted) {
          if (voiceSessionActiveRef.current || voiceSessionAtEntry) {
            const speakForced = voiceSessionAtEntry && !suppressAutoSpeakForNextReplyRef.current;
            suppressAutoSpeakForNextReplyRef.current = false;
            if (replacement.content.trim()) await speakVoiceReply(replacement.content, speakForced);
            const activeMode = voiceSessionModeRef.current;
            if (activeMode && !voiceTurnFinalizingRef.current && shouldContinueVoiceSession(activeMode, settings.autoSubmitVoice)) await startVoiceCapture(activeMode);
          } else {
            const autoSpeak = shouldAutoSpeakTextReply(
              settings.autoSpeakReplies,
              settings.voiceOutputEnabled,
              voiceSessionActiveRef.current,
              suppressAutoSpeakForNextReplyRef.current,
            );
            suppressAutoSpeakForNextReplyRef.current = false;
            if (autoSpeak && replacement.content.trim()) await speakReplyMessage(replacement.id, replacement.content);
          }
        } else {
          suppressAutoSpeakForNextReplyRef.current = false;
        }
      }
    };
    if (index < messages.length - 1) {
      Alert.alert(
        'উত্তর আবার তৈরি করবেন?',
        'এই উত্তরের পরের বার্তাগুলো মুছে যাবে।',
        [
          { text: 'বাতিল', style: 'cancel' },
          { text: 'চালিয়ে যান', onPress: () => { void runRegenerate(); } },
        ],
      );
      return;
    }
    await runRegenerate();
  }, [busy, messages, releaseGeneration, setError, setMessages, settings, speakReplyMessage, speakVoiceReply, startVoiceCapture]);

  const playMessage = useCallback((message: ChatMessage) => {
    if (!settings.voiceOutputEnabled) return;
    if (speakingMessageId === message.id) {
      stopSpeaking();
      speakingOwnerRef.current = null;
      setSpeakingMessageId(null);
      setSpeakingText('');
      return;
    }
    setError(null);
    claimSpeakingOwner(message.id);
    const release = () => releaseSpeakingOwner(message.id);
    const started = speak(
      applyPronunciationDictionary(message.content, settings.pronunciationDictionary ?? {}),
      selectedLang,
      {
        onDone: release,
        onStopped: release,
        onError: () => {
          if (release()) {
            setError('উত্তরটি শোনানো যায়নি। আবার চেষ্টা করুন।');
          }
        },
      },
      settings.voiceIdentifier,
    );
    if (!started) release();
  }, [claimSpeakingOwner, releaseSpeakingOwner, selectedLang, setError, speakingMessageId, settings.pronunciationDictionary, settings.voiceIdentifier, settings.voiceOutputEnabled]);

  const shareMessage = async (message: ChatMessage) => {
    if (busy) {
      setError('উত্তর শেষ হলে বার্তা শেয়ার করা যাবে।');
      return;
    }
    try {
      await Share.share({ message: message.content, title: 'Badboy AI উত্তর' });
    } catch {
      setError('বার্তাটি শেয়ার করা যায়নি।');
    }
  };

  const clearChat = () => {
    Alert.alert(
      'চ্যাট ইতিহাস মুছবেন?',
      'সংরক্ষিত চ্যাট মুছে যাবে। এই কাজটি ফিরিয়ে আনা সম্ভব নয়।',
      [
        { text: 'বাতিল', style: 'cancel' },
        {
          text: 'মুছে ফেলুন',
          style: 'destructive',
          onPress: () => {
            resetConversationGeneration();
            stopSpeaking();
            speakingOwnerRef.current = null;
            setSpeakingMessageId(null);
            setSpeakingText('');
            void clearPersistedChat().catch(() => setError('চ্যাট ইতিহাস মছে ফেলা যায়নি।'));
          },
        },
      ],
    );
  };

  // Header badge tracks chat/online state. Standby/offline lives on the
  // floating bubble only — see getFloatingVoiceStatusText.
  const statusInput = {
    transcribing,
    listening,
    wakeDetected,
    speakingMessageId,
    busy,
    chainProviderLabel,
    voiceSessionMode,
    onlineAI: settings.onlineAI,
  };
  const getStatusText = () => getChatHeaderStatusText(statusInput);
  const getStatusColor = () => getChatHeaderStatusColor(statusInput, colors);

  const floatingVoiceStatus = getFloatingVoiceStatusText({
    voiceStandbyOffline,
    wakeWordEnabled: settings.wakeWordEnabled,
    voiceInputEnabled: settings.voiceInputEnabled,
    voiceProcessingConsent: settings.voiceProcessingConsent,
    wakeWordReady,
    transcribing,
    listening,
    liveTranscript,
    speakingMessageId,
    speakingText,
    busy,
    voiceSessionMode,
  });

  useEffect(() => {
    // Not gated on floatingAssistantEnabled: a wake detection restores the
    // bubble even when the always-on floating service is off, and its status
    // text (শুনছি…/ভাবছি…/বলছি…) must still update live on the bubble.
    // setFloatingAssistantStatus fails closed without overlay permission and
    // the catch keeps the chat/voice turn unaffected either way.
    if (Platform.OS !== 'android') return;
    void setFloatingAssistantStatus(floatingVoiceStatus).catch(() => undefined);
  }, [floatingVoiceStatus]);

  // Clear a stale offline-mode banner when the app comes back online:
  // sendMessage sets it while Online AI is off, and nothing cleared it on
  // re-enable, so it stayed visible over an Online/ready header.
  useEffect(() => {
    if (settings.onlineAI) setError(null);
  }, [settings.onlineAI]);

  const openYouTubeUrl = async (webUrl: string, appUrl: string) => {
    try {
      const canApp = await Linking.canOpenURL(appUrl).catch(() => false);
      if (canApp) {
        await Linking.openURL(appUrl);
      } else {
        await Linking.openURL(webUrl);
      }
    } catch {
      Linking.openURL(webUrl).catch(() => {
        setError('YouTube লিঙ্কটি খোলা যায়নি।');
      });
    }
  };

  const renderMessage = ({ item }: { item: ChatMessage }) => (
    <ChatMessageItem
      item={item}
      colors={colors}
      busy={busy}
      voiceOutputEnabled={settings.voiceOutputEnabled}
      speakingMessageId={speakingMessageId}
      onOpenYouTube={(webUrl, appUrl) => {
        void openYouTubeUrl(webUrl, appUrl);
      }}
      onPlayYouTubeInApp={(query) => {
        router.push({ pathname: '/youtube-player', params: { q: query } } as never);
      }}
      onPlayMessage={(message) => {
        void playMessage(message);
      }}
      onShareMessage={(message) => {
        void shareMessage(message);
      }}
      onExpertReview={(content) => {
        setExpertReviewDraft(content);
        // Land on the Developer category (same deep link as the drawer
        // entry) where the Expert Review draft is consumed, instead of
        // whatever category was retained in the Settings tab.
        router.push('/(tabs)/settings?section=developer' as never);
      }}
      onRegenerate={(message) => {
        void regenerateAnswer(message);
      }}
    />
  );

  const bannerError = error ?? storageError;

  return (
    <KeyboardAvoidingView
      style={[chatScreenStyles.screen, { backgroundColor: colors.background }]}
      behavior="padding"
      automaticOffset
      keyboardVerticalOffset={0}
    >
      <ChatHeader
        colors={colors}
        compactLayout={compactLayout}
        pulse={corePulse}
        developerMode={settings.developerMode}
        onlineAI={settings.onlineAI}
        localOmniRouteEnabled={settings.localOmniRouteEnabled}
        aiProvider={settings.aiProvider}
        localOmniRouteModel={settings.localOmniRouteModel}
        aiModel={settings.aiModel}
        languageLabel={getVoiceLanguageLabel(selectedLang)}
        statusText={getStatusText()}
        statusColor={getStatusColor()}
        onOpenDrawer={() => setDrawerOpen(true)}
        onOpenSettings={() => router.push('/(tabs)/settings' as never)}
        onOpenProviderSettings={() => router.push('/(tabs)/settings?section=ai' as never)}
        onOpenModelSettings={() => router.push('/(tabs)/settings?section=ai' as never)}
        onOpenTools={() => setDrawerModal('tools')}
        onOpenOptions={showChatOptions}
        onToggleLanguage={() => {
          const nextLang = toggleQuickVoiceLanguage(selectedLang);
          setSelectedLang(nextLang);
          updateSettings({ voiceLanguage: nextLang });
        }}
        onNewChat={startNewChat}
      />

      <ChatDrawer
        open={drawerOpen}
        colors={colors}
        insets={insets}
        onClose={() => setDrawerOpen(false)}
        onNewChat={() => {
          setDrawerOpen(false);
          startNewChat();
        }}
        onSearch={() => {
          setDrawerOpen(false);
          setChatSearch('');
          setDrawerModal('search');
        }}
        onHistory={() => {
          setDrawerOpen(false);
          setDrawerModal('history');
        }}
        onOptions={() => {
          setDrawerOpen(false);
          setDrawerModal('options');
        }}
        onSettings={() => {
          setDrawerOpen(false);
          router.push('/(tabs)/settings' as never);
        }}
        onAiStyle={() => {
          setDrawerOpen(false);
          chooseAiStyle();
        }}
        onCreative={() => {
          setDrawerOpen(false);
          showCreativeOptions();
        }}
        onDeveloperMode={() => {
          setDrawerOpen(false);
          updateSettings({ developerMode: true });
          router.push('/developer-chat' as never);
        }}
        onHelp={() => {
          setDrawerOpen(false);
          Alert.alert('Badboy AI', 'ব্যক্তিগত AI সহকারী • Cloudflare');
        }}
      />

      <ChatModal
        mode={drawerModal}
        colors={colors}
        insets={insets}
        messages={messages}
        search={chatSearch}
        onChangeSearch={setChatSearch}
        onClose={() => setDrawerModal(null)}
        onSelectTool={(label) => {
          setDrawerModal(null);
          setDraft(label);
        }}
        onCaptureScreen={() => {
          setDrawerModal(null);
          void captureCurrentScreen(350);
        }}
        onChooseAiStyle={() => {
          setDrawerModal(null);
          chooseAiStyle();
        }}
        onShowCreativeOptions={() => {
          setDrawerModal(null);
          showCreativeOptions();
        }}
        onRequestNewChat={() => {
          setDrawerModal(null);
          startNewChat();
        }}
        onConfirmNewChat={() => {
          resetConversationGeneration();
          stopSpeaking();
          speakingOwnerRef.current = null;
          setSpeakingMessageId(null);
          setSpeakingText('');
          void clearPersistedChat().catch(() => setError('চ্যাট ইতিহাস মছে ফেলা যায়নি।'));
          setDraft('');
          setError(null);
          setDrawerModal(null);
        }}
        onShareConversation={() => {
          setDrawerModal(null);
          void shareConversation();
        }}
        onClearChat={() => {
          setDrawerModal(null);
          clearChat();
        }}
      />

      {!messages.length ? (
        <ChatWelcome colors={colors} onOpenTools={() => setDrawerModal('tools')} />
      ) : (
        <FlatList
          ref={listRef}
          testID="chat-message-list"
          data={[...messages].reverse()}
          keyExtractor={(item) => item.id}
          renderItem={renderMessage}
          inverted
          contentContainerStyle={[chatScreenStyles.messageList, { paddingHorizontal: compactLayout ? 10 : 16 }]}
          keyboardShouldPersistTaps="handled"
          onScroll={({ nativeEvent }) => {
            const nearLatest = isNearLatestMessageList(nativeEvent.contentOffset.y);
            isNearLatestMessageRef.current = nearLatest;
            setShowJumpToLatest(!nearLatest);
          }}
          scrollEventThrottle={16}
          onContentSizeChange={() => {
            if (isNearLatestMessageRef.current) {
              listRef.current?.scrollToOffset({ offset: 0, animated: true });
            }
          }}
          ListFooterComponent={
            settings.autoImprove && settings.onlineAI ? (
              <Pressable
                onPress={requestImprovement}
                disabled={improving || busy}
                style={chatScreenStyles.improveButton}
              >
                {improving ? <ActivityIndicator size="small" color={colors.primary} /> : <Feather name="sliders" size={14} color={colors.primary} />}
                <Text style={{ color: colors.primary, fontSize: 13, fontWeight: '600' }}>শৈলী সংশোধন</Text>
              </Pressable>
            ) : undefined
          }
        />
      )}

      {showJumpToLatest ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="সর্বশেষ বার্তায় ফিরে যান"
          onPress={() => {
            isNearLatestMessageRef.current = true;
            setShowJumpToLatest(false);
            listRef.current?.scrollToOffset({ offset: 0, animated: true });
          }}
          style={{
            alignSelf: 'flex-end',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            marginHorizontal: 14,
            marginBottom: 6,
            paddingHorizontal: 12,
            paddingVertical: 7,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.card,
          }}
        >
          <Feather name="arrow-down" size={13} color={colors.primary} />
          <Text style={{ color: colors.foreground, fontSize: 12, fontWeight: '600' }}>সর্বশেষ বার্তা</Text>
        </Pressable>
      ) : null}

      <ChatAgentStatusStrip
        mutedForeground={colors.mutedForeground}
        agentStageStatus={agentStageStatus}
        agentRouteStatus={agentRouteStatus}
      />

      {bannerError ? (
        <ChatErrorBanner
          colors={colors}
          error={bannerError}
          showOwnerLoginAction={isOwnerLoginRequiredError(bannerError)}
          onOwnerLoginPress={() => {
            void signOut().catch((cause) => {
              setError(cause instanceof Error ? cause.message : 'Owner session reset করা যায়নি। আবার চেষ্টা করুন।');
            });
          }}
        />
      ) : null}

      {pendingVoiceRetryUri ? (
        <View style={{ marginHorizontal: 14, marginBottom: 6, gap: 4 }}>
          {voiceRetryError ? (
            <Text testID="voice-retry-error" style={{ color: colors.destructive, fontSize: 12 }}>
              {voiceRetryError}
            </Text>
          ) : null}
          <Pressable
            testID="voice-retry"
            accessibilityRole="button"
            accessibilityLabel="ভয়েস আবার পাঠান"
            disabled={transcribing}
            onPress={() => void retryVoiceTranscription()}
            style={{
              alignSelf: 'flex-start',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.secondary,
              opacity: transcribing ? 0.6 : 1,
            }}
          >
            {transcribing
              ? <ActivityIndicator size="small" color={colors.primary} />
              : <Feather name="refresh-cw" size={14} color={colors.primary} />}
            <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>
              {transcribing ? 'আবার পাঠানো হচ্ছে…' : 'আবার চেষ্টা করুন'}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <ChatComposer
        colors={colors}
        insets={insets}
        compactLayout={compactLayout}
        responsiveScale={responsiveScale}
        fontScale={fontScale}
        draft={draft}
        onChangeDraft={setDraft}
        onSend={() => void sendMessage(draft)}
        onStopGenerating={stopGeneration}
        onPickAttachment={() => void pickChatAttachment()}
        pendingAttachments={pendingAttachments}
        onRemoveAttachment={removePendingAttachment}
        attachmentBusy={attachmentBusy}
        busy={busy}
        voiceSessionMode={voiceSessionMode}
        listening={listening}
        transcribing={transcribing}
        voiceInputEnabled={settings.voiceInputEnabled}
        voiceProcessingConsent={settings.voiceProcessingConsent}
        onToggleVoice={() => void toggleVoice()}
        onStartLiveVoice={() => void startLiveVoiceConversation()}
        onStopLiveVoice={() => void stopLiveVoiceConversation()}
      />
    </KeyboardAvoidingView>
  );
}
