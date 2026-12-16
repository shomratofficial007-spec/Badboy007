import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';

import { readLocalState, persistMessages, persistSettings, removeMemoryNote, storeMemoryNote, updateMemoryNote, trimChatHistory } from '@/lib/assistant/storage';
import { hasEventListenerPair, installChatPersistLifecycleFlush } from '@/lib/assistant/chatPersistLifecycle';
import { createChatPersistScheduler } from '@/lib/assistant/messagePersistScheduler';
import { DEFAULT_SETTINGS, mergeAssistantSettings, type AssistantSettings, type ChatMessage, type MemoryNote } from '@/lib/assistant/types';

export type SetMessagesUpdate = ChatMessage[] | ((current: ChatMessage[]) => ChatMessage[]);

interface AssistantContextValue {
  ready: boolean;
  messages: ChatMessage[];
  memories: MemoryNote[];
  settings: AssistantSettings;
  storageError: string | null;
  setMessages: (update: SetMessagesUpdate) => void;
  updateSettings: (update: Partial<AssistantSettings>) => void;
  saveMemory: (title: string, content: string) => Promise<void>;
  updateMemory: (id: string, title: string, content: string) => Promise<void>;
  deleteMemory: (id: string) => Promise<void>;
  clearChat: () => Promise<void>;
  /** Monotonic conversation generation; bumped whenever chat history is cleared. */
  conversationEpochRef: React.MutableRefObject<number>;
  /** Screens with an in-flight stream register here so any clear can abort it. */
  registerConversationResetHandler: (handler: () => void) => () => void;
  expertReviewDraft: string;
  setExpertReviewDraft: (value: string) => void;
  clearExpertReviewDraft: () => void;
}

const AssistantContext = createContext<AssistantContextValue | null>(null);
let idCounter = 0;

function createId(prefix: string) {
  idCounter += 1;
  return `${prefix}-${Date.now()}-${idCounter}-${Math.random().toString(36).slice(2, 9)}`;
}

export function useAssistant() {
  const value = useContext(AssistantContext);
  if (!value) throw new Error('useAssistant must be used inside AssistantProvider.');
  return value;
}

export function AssistantProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [messages, setMessagesState] = useState<ChatMessage[]>([]);
  const [memories, setMemories] = useState<MemoryNote[]>([]);
  const [settings, setSettings] = useState<AssistantSettings>(DEFAULT_SETTINGS);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [expertReviewDraft, setExpertReviewDraftState] = useState('');
  // Persist chat history through a trailing debounce so streaming updates do
  // not rewrite the full transcript on every animation frame.
  const chatPersistSchedulerRef = useRef<ReturnType<typeof createChatPersistScheduler<ChatMessage[]>> | null>(null);
  if (chatPersistSchedulerRef.current === null) {
    chatPersistSchedulerRef.current = createChatPersistScheduler<ChatMessage[]>(
      (next) => persistMessages(next),
      () => setStorageError('Chat history could not be saved on this device.'),
    );
  }
  // Shared across every screen: clearing history must invalidate in-flight
  // generations even when Settings (not the Chat screen) starts the clear.
  const conversationEpochRef = useRef(0);
  const conversationResetHandlersRef = useRef(new Set<() => void>());

  useEffect(() => {
    let mounted = true;
    readLocalState()
      .then((state) => {
        if (!mounted) return;
        setMessagesState(state.messages);
        setMemories(state.memories);
        setSettings(mergeAssistantSettings(state.settings));
        setStorageError(state.storageError ?? null);
        setReady(true);
      })
      .catch((cause) => {
        if (!mounted) return;
        setStorageError(
          cause instanceof Error
            ? cause.message
            : 'Local storage could not be opened. Your data was not sent anywhere.',
        );
        setReady(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (ready) {
      chatPersistSchedulerRef.current?.schedule(messages);
    }
  }, [messages, ready]);

  // Flush any pending trailing chat write when the provider unmounts or the
  // page/app starts going away. Browsers do not run React cleanup on reload,
  // and a backgrounded native app can be terminated before its debounce fires.
  useEffect(() => {
    const windowTarget =
      typeof window !== 'undefined' && hasEventListenerPair(window)
        ? window
        : null;
    const documentTarget =
      typeof document !== 'undefined' && hasEventListenerPair(document)
        ? document
        : null;
    const uninstall = installChatPersistLifecycleFlush({
      flush: () => chatPersistSchedulerRef.current?.flush(),
      flushSync: () => chatPersistSchedulerRef.current?.flushSync(),
      windowTarget,
      documentTarget,
      appState: AppState,
      syncOnExit: true,
    });
    return () => {
      uninstall();
      // The error boundary unmounts the provider without a pagehide event, and
      // its restart button can reload before the debounce fires. Start the
      // pending write from the cleanup itself.
      chatPersistSchedulerRef.current?.flushSync();
    };
  }, []);

  useEffect(() => {
    if (ready) {
      persistSettings(settings).catch(() =>
        setStorageError('Assistant settings could not be saved on this device.'),
      );
    }
  }, [settings, ready]);

  const setMessages = useCallback((update: SetMessagesUpdate) => {
    setMessagesState((current) => trimChatHistory(
      typeof update === 'function' ? update(current) : update,
    ));
  }, []);

  const updateSettings = useCallback((update: Partial<AssistantSettings>) => {
    setSettings((current) => mergeAssistantSettings({ ...current, ...update }));
  }, []);

  const saveMemory = useCallback(
    async (title: string, content: string) => {
      const note: MemoryNote = {
        id: createId('memory'),
        title: title.trim(),
        content: content.trim(),
        createdAt: new Date().toISOString(),
      };
      const next = [note, ...memories];
      await storeMemoryNote(note, memories);
      setMemories(next);
      setStorageError(null);
    },
    [memories],
  );

  const updateMemory = useCallback(
    async (id: string, title: string, content: string) => {
      const existing = memories.find((note) => note.id === id);
      if (!existing) throw new Error('Memory note not found.');
      const updated: MemoryNote = {
        ...existing,
        title: title.trim(),
        content: content.trim(),
      };
      const next = await updateMemoryNote(updated, memories);
      setMemories(next);
      setStorageError(null);
    },
    [memories],
  );

  const deleteMemory = useCallback(
    async (id: string) => {
      const next = memories.filter((note) => note.id !== id);
      await removeMemoryNote(id, next);
      setMemories(next);
      setStorageError(null);
    },
    [memories],
  );

  const registerConversationResetHandler = useCallback((handler: () => void) => {
    conversationResetHandlersRef.current.add(handler);
    return () => {
      conversationResetHandlersRef.current.delete(handler);
    };
  }, []);

  const clearChat = useCallback(async () => {
    // Drop any trailing write queued for the previous transcript before
    // persisting the empty history immediately.
    chatPersistSchedulerRef.current?.cancel();
    // Invalidate every in-flight generation before its late abort handler can
    // restore the deleted transcript, then let mounted screens release their
    // stream locks/controllers synchronously.
    conversationEpochRef.current += 1;
    for (const reset of [...conversationResetHandlersRef.current]) {
      try {
        reset();
      } catch {
        // One screen's reset failure must not block clearing local history.
      }
    }
    setMessagesState([]);
    try {
      await persistMessages([]);
    } catch {
      setStorageError('Chat history could not be saved on this device.');
    }
  }, []);

  const setExpertReviewDraft = useCallback((value: string) => {
    setExpertReviewDraftState(value);
  }, []);

  const clearExpertReviewDraft = useCallback(() => {
    setExpertReviewDraftState('');
  }, []);

  const value = useMemo(
    () => ({
      ready,
      messages,
      memories,
      settings,
      storageError,
      setMessages,
      updateSettings,
      saveMemory,
      updateMemory,
      deleteMemory,
      clearChat,
      conversationEpochRef,
      registerConversationResetHandler,
      expertReviewDraft,
      setExpertReviewDraft,
      clearExpertReviewDraft,
    }),
    [ready, messages, memories, settings, storageError, setMessages, updateSettings, saveMemory, updateMemory, deleteMemory, clearChat, registerConversationResetHandler, expertReviewDraft, setExpertReviewDraft, clearExpertReviewDraft],
  );

  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}
