import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { readLocalState, persistMessages, persistSettings, removeMemoryNote, storeMemoryNote, updateMemoryNote } from '@/lib/assistant/storage';
import { DEFAULT_SETTINGS, mergeAssistantSettings, type AssistantSettings, type ChatMessage, type MemoryNote } from '@/lib/assistant/types';

interface AssistantContextValue {
  ready: boolean;
  messages: ChatMessage[];
  memories: MemoryNote[];
  settings: AssistantSettings;
  storageError: string | null;
  setMessages: (messages: ChatMessage[]) => void;
  updateSettings: (update: Partial<AssistantSettings>) => void;
  saveMemory: (title: string, content: string) => Promise<void>;
  updateMemory: (id: string, title: string, content: string) => Promise<void>;
  deleteMemory: (id: string) => Promise<void>;
  clearChat: () => Promise<void>;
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
      persistMessages(messages).catch(() =>
        setStorageError('Chat history could not be saved on this device.'),
      );
    }
  }, [messages, ready]);

  useEffect(() => {
    if (ready) {
      persistSettings(settings).catch(() =>
        setStorageError('Assistant settings could not be saved on this device.'),
      );
    }
  }, [settings, ready]);

  const setMessages = useCallback((next: ChatMessage[]) => {
    setMessagesState(next);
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

  const clearChat = useCallback(async () => {
    setMessagesState([]);
    await persistMessages([]);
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
      expertReviewDraft,
      setExpertReviewDraft,
      clearExpertReviewDraft,
    }),
    [ready, messages, memories, settings, storageError, setMessages, updateSettings, saveMemory, updateMemory, deleteMemory, clearChat, expertReviewDraft, setExpertReviewDraft, clearExpertReviewDraft],
  );

  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}
