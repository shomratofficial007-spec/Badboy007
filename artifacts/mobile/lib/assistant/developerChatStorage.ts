import AsyncStorage from '@react-native-async-storage/async-storage';

import type { ChatMessage } from './types';

// Developer chats are stored apart from the ordinary chat history
// (`oi-assistant-chat-v1` in storage.ts) so the two histories never mix.
const INDEX_KEY = 'oi-assistant-developer-chats-v1';
const THREAD_PREFIX = 'oi-assistant-developer-chat-';
const MAX_TITLE_LENGTH = 48;

export const DEVELOPER_CHAT_INDEX_KEY = INDEX_KEY;
export const developerThreadKey = (id: string) => THREAD_PREFIX + id;

export interface DeveloperThreadSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeveloperThread extends DeveloperThreadSummary {
  messages: ChatMessage[];
}

interface DeveloperStorageAdapter {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

const defaultStorage: DeveloperStorageAdapter = {
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
};

let idCounter = 0;

export function createDeveloperThreadId(): string {
  idCounter += 1;
  return `dev-${Date.now()}-${idCounter}-${Math.random().toString(36).slice(2, 9)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseSummary(value: unknown): DeveloperThreadSummary | null {
  if (!isRecord(value)) return null;
  const { id, title, createdAt, updatedAt } = value;
  if (typeof id !== 'string' || !id) return null;
  if (typeof title !== 'string' || !title) return null;
  if (typeof createdAt !== 'string' || !createdAt || typeof updatedAt !== 'string' || !updatedAt) return null;
  return { id, title, createdAt, updatedAt };
}

export function parseDeveloperThreadIndex(value: string | null): DeveloperThreadSummary[] {
  if (!value) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map(parseSummary)
    .filter((item): item is DeveloperThreadSummary => item !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function isStoredMessage(value: unknown): value is ChatMessage {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string' && Boolean(value.id)
    && (value.role === 'user' || value.role === 'assistant')
    && typeof value.content === 'string'
    && typeof value.createdAt === 'string';
}

export function parseDeveloperThread(value: string | null, expectedId: string): DeveloperThread | null {
  if (!value) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  const summary = parseSummary(parsed);
  if (!summary || summary.id !== expectedId || !isRecord(parsed)) return null;
  const messages = Array.isArray(parsed.messages)
    ? parsed.messages.filter(isStoredMessage)
    : [];
  return { ...summary, messages };
}

export function developerThreadTitle(messages: ChatMessage[]): string {
  const firstUser = messages.find((message) => message.role === 'user' && message.content.trim());
  const source = firstUser?.content.trim() ?? '';
  if (!source) return 'নতুন ডেভেলপার চ্যাট';
  const singleLine = source.replace(/\s+/g, ' ');
  return singleLine.length > MAX_TITLE_LENGTH
    ? `${singleLine.slice(0, MAX_TITLE_LENGTH)}…`
    : singleLine;
}

export async function loadDeveloperThreadIndex(
  storage: DeveloperStorageAdapter = defaultStorage,
): Promise<DeveloperThreadSummary[]> {
  return parseDeveloperThreadIndex(await storage.getItem(INDEX_KEY));
}

export async function loadDeveloperThreads(
  storage: DeveloperStorageAdapter = defaultStorage,
): Promise<DeveloperThread[]> {
  const index = await loadDeveloperThreadIndex(storage);
  const results = await Promise.allSettled(
    index.map(async (summary) => parseDeveloperThread(
      await storage.getItem(developerThreadKey(summary.id)),
      summary.id,
    )),
  );
  return results.flatMap((result) => (result.status === 'fulfilled' && result.value ? [result.value] : []));
}

export async function loadDeveloperThread(
  id: string,
  storage: DeveloperStorageAdapter = defaultStorage,
): Promise<DeveloperThread | null> {
  return parseDeveloperThread(await storage.getItem(developerThreadKey(id)), id);
}

async function persistIndex(index: DeveloperThreadSummary[], storage: DeveloperStorageAdapter) {
  const sorted = [...index].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  await storage.setItem(INDEX_KEY, JSON.stringify(sorted));
}

export async function saveDeveloperThread(
  thread: DeveloperThread,
  storage: DeveloperStorageAdapter = defaultStorage,
): Promise<DeveloperThread> {
  const saved: DeveloperThread = {
    ...thread,
    title: thread.title.trim() ? thread.title : developerThreadTitle(thread.messages),
  };
  await storage.setItem(developerThreadKey(saved.id), JSON.stringify(saved));
  const index = await loadDeveloperThreadIndex(storage);
  const summary: DeveloperThreadSummary = {
    id: saved.id,
    title: saved.title,
    createdAt: saved.createdAt,
    updatedAt: saved.updatedAt,
  };
  await persistIndex([summary, ...index.filter((item) => item.id !== saved.id)], storage);
  return saved;
}

export async function createDeveloperThread(
  storage: DeveloperStorageAdapter = defaultStorage,
): Promise<DeveloperThread> {
  const now = new Date().toISOString();
  return saveDeveloperThread(
    { id: createDeveloperThreadId(), title: 'নতুন ডেভেলপার চ্যাট', createdAt: now, updatedAt: now, messages: [] },
    storage,
  );
}

export async function deleteDeveloperThread(
  id: string,
  storage: DeveloperStorageAdapter = defaultStorage,
): Promise<void> {
  await storage.removeItem(developerThreadKey(id));
  const index = await loadDeveloperThreadIndex(storage);
  await persistIndex(index.filter((item) => item.id !== id), storage);
}

export async function clearDeveloperThreads(
  storage: DeveloperStorageAdapter = defaultStorage,
): Promise<void> {
  const index = await loadDeveloperThreadIndex(storage);
  await Promise.all(index.map((item) => storage.removeItem(developerThreadKey(item.id))));
  await storage.removeItem(INDEX_KEY);
}
