import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const values = new Map<string, string>();
mock.module('@react-native-async-storage/async-storage', {
  defaultExport: {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => { values.set(key, value); },
    removeItem: async (key: string) => { values.delete(key); },
  },
});

const load = () => import('./developerChatStorage');

test('developer thread index parsing drops malformed entries and sorts newest first', async () => {
  const { parseDeveloperThreadIndex } = await load();
  assert.deepEqual(parseDeveloperThreadIndex(null), []);
  assert.deepEqual(parseDeveloperThreadIndex('not json'), []);
  assert.deepEqual(parseDeveloperThreadIndex('{}'), []);

  const parsed = parseDeveloperThreadIndex(JSON.stringify([
    { id: 'a', title: 'পুরনো', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' },
    { id: '', title: 'ভাঙা', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-03T00:00:00.000Z' },
    { id: 'b', title: 'নতুন', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-05T00:00:00.000Z' },
    'junk',
  ]));
  assert.deepEqual(parsed.map((item) => item.id), ['b', 'a']);
});

test('thread parsing requires the matching id and keeps only valid messages', async () => {
  const { parseDeveloperThread } = await load();
  const thread = {
    id: 'dev-1',
    title: 'শিরোনাম',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:01.000Z',
    messages: [
      { id: 'm1', role: 'user', content: 'হ্যালো', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'm2', role: 'system', content: 'বাদ', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'm3', role: 'assistant', content: 42, createdAt: '2026-01-01T00:00:00.000Z' },
    ],
  };
  const parsed = parseDeveloperThread(JSON.stringify(thread), 'dev-1');
  assert.equal(parsed?.messages.length, 1);
  assert.equal(parsed?.messages[0].id, 'm1');
  assert.equal(parseDeveloperThread(JSON.stringify(thread), 'dev-2'), null);
  assert.equal(parseDeveloperThread('broken', 'dev-1'), null);
});

test('save, load and delete keep developer chats separate from ordinary chat storage', async () => {
  values.clear();
  const {
    createDeveloperThread,
    loadDeveloperThreads,
    saveDeveloperThread,
    deleteDeveloperThread,
    developerThreadKey,
  } = await load();

  const thread = await createDeveloperThread();
  const withMessage = {
    ...thread,
    title: '',
    updatedAt: '2026-01-01T00:00:02.000Z',
    messages: [{ id: 'm1', role: 'user' as const, content: 'একটা ফিচার বানাও', createdAt: '2026-01-01T00:00:02.000Z' }],
  };
  const saved = await saveDeveloperThread(withMessage);
  assert.equal(saved.title, 'একটা ফিচার বানাও');
  assert.ok(values.has(developerThreadKey(saved.id)));
  assert.equal(values.has('oi-assistant-chat-v1'), false);

  const loaded = await loadDeveloperThreads();
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].messages.length, 1);

  await deleteDeveloperThread(saved.id);
  assert.equal(values.has(developerThreadKey(saved.id)), false);
  assert.deepEqual(await loadDeveloperThreads(), []);
});

test('title falls back and truncates long first user messages', async () => {
  const { developerThreadTitle } = await load();
  assert.equal(developerThreadTitle([]), 'নতুন ডেভেলপার চ্যাট');
  const long = 'অ'.repeat(80);
  const title = developerThreadTitle([
    { id: 'm1', role: 'user', content: long, createdAt: '2026-01-01T00:00:00.000Z' },
  ]);
  assert.ok(title.endsWith('…'));
  assert.ok(title.length <= 49);
});
