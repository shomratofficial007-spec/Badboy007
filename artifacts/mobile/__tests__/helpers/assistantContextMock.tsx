import React, { createContext, useContext, useMemo, useRef, useState } from 'react';

import {
  DEFAULT_SETTINGS,
  type AssistantSettings,
  type ChatMessage,
  type MemoryNote,
} from '@/lib/assistant/types';

type AssistantMockValue = {
  ready: boolean;
  messages: ChatMessage[];
  memories: MemoryNote[];
  settings: AssistantSettings;
  storageError: string | null;
  setMessages: (messages: ChatMessage[] | ((current: ChatMessage[]) => ChatMessage[])) => void;
  updateSettings: (update: Partial<AssistantSettings>) => void;
  saveMemory: (title: string, content: string) => Promise<void>;
  updateMemory: (id: string, title: string, content: string) => Promise<void>;
  deleteMemory: (id: string) => Promise<void>;
  clearChat: () => Promise<void>;
  conversationEpochRef: React.MutableRefObject<number>;
  registerConversationResetHandler: (handler: () => void) => () => void;
  expertReviewDraft: string;
  setExpertReviewDraft: (value: string) => void;
  clearExpertReviewDraft: () => void;
};

const AssistantMockContext = createContext<AssistantMockValue | null>(null);

export const mockAssistantState = {
  lastExpertReviewDraft: '',
  settingsUpdates: [] as Array<Partial<AssistantSettings>>,
};

export const testSettings: AssistantSettings = {
  ...DEFAULT_SETTINGS,
  // Keep native wake-word and microphone paths out of the UI test.
  wakeWordEnabled: false,
  voiceProcessingConsent: false,
  autoSubmitVoice: false,
};

export function AssistantMockProvider({
  children,
  initialMessages = [],
  initialSettings,
  storageError = null,
}: {
  children: React.ReactNode;
  initialMessages?: ChatMessage[];
  initialSettings?: Partial<AssistantSettings>;
  storageError?: string | null;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [settings, setSettings] = useState<AssistantSettings>({
    ...testSettings,
    ...initialSettings,
  });
  const [expertReviewDraft, setExpertReviewDraft] = useState('');
  const conversationEpochRef = useRef(0);
  const resetHandlersRef = useRef(new Set<() => void>());

  const value = useMemo<AssistantMockValue>(
    () => ({
      ready: true,
      messages,
      memories: [],
      settings,
      storageError,
      setMessages,
      updateSettings: (update) => {
        mockAssistantState.settingsUpdates.push(update);
        setSettings((current) => ({ ...current, ...update }));
      },
      saveMemory: async () => {},
      updateMemory: async () => {},
      deleteMemory: async () => {},
      clearChat: async () => {
        conversationEpochRef.current += 1;
        for (const reset of [...resetHandlersRef.current]) reset();
        setMessages([]);
      },
      conversationEpochRef,
      registerConversationResetHandler: (handler) => {
        resetHandlersRef.current.add(handler);
        return () => {
          resetHandlersRef.current.delete(handler);
        };
      },
      expertReviewDraft,
      setExpertReviewDraft: (next) => {
        mockAssistantState.lastExpertReviewDraft = next;
        setExpertReviewDraft(next);
      },
      clearExpertReviewDraft: () => setExpertReviewDraft(''),
    }),
    [messages, settings, expertReviewDraft, storageError],
  );

  return (
    <AssistantMockContext.Provider value={value}>{children}</AssistantMockContext.Provider>
  );
}

export function useAssistant() {
  const value = useContext(AssistantMockContext);
  if (!value) throw new Error('useAssistant mock must be used inside AssistantMockProvider.');
  return value;
}
