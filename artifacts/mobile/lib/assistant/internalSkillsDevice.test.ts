import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import vm from 'node:vm';

// ---- Native module mocks -------------------------------------------------

let randomMode: 'ok' | 'reject' | 'short' = 'ok';
let randomCalls = 0;
const secureValues = new Map<string, string>();
let pickerResult: unknown = { canceled: true, assets: null };
const pickerCalls: Array<Record<string, unknown>> = [];
const expoFiles = new Map<string, string>();
const expoDirs = new Set<string>([
  'file:///docs/',
  'file:///docs/internal-skills/',
  'file:///docs/internal-skills/files/',
  'file:///docs/internal-skills/files/imports/',
]);

mock.module('expo-crypto', {
  namedExports: {
    getRandomBytesAsync: async (length: number) => {
      randomCalls += 1;
      if (randomMode === 'reject') throw new Error('native CSPRNG unavailable');
      if (randomMode === 'short') return Uint8Array.from([1, 2]);
      return Uint8Array.from({ length }, (_, index) => (index * 17 + 3) & 0xff);
    },
    getRandomBytes: () => {
      throw new Error('synchronous getRandomBytes must never be used for secrets');
    },
  },
});

mock.module('expo-secure-store', {
  namedExports: {
    getItemAsync: async (key: string) => secureValues.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => {
      secureValues.set(key, value);
    },
    deleteItemAsync: async (key: string) => {
      secureValues.delete(key);
    },
  },
});

mock.module('expo-document-picker', {
  namedExports: {
    getDocumentAsync: async (options: Record<string, unknown>) => {
      pickerCalls.push(options);
      return pickerResult;
    },
  },
});

mock.module('expo-file-system/legacy', {
  namedExports: {
    documentDirectory: 'file:///docs/',
    EncodingType: { UTF8: 'utf8', Base64: 'base64' },
    getInfoAsync: async (uri: string) => {
      if (expoDirs.has(uri)) return { exists: true, isDirectory: true };
      if (expoFiles.has(uri)) return { exists: true, isDirectory: false, size: expoFiles.get(uri)!.length };
      return { exists: false, isDirectory: false };
    },
    readAsStringAsync: async (uri: string, options?: { encoding?: string }) => {
      const value = expoFiles.get(uri);
      if (value === undefined) throw new Error(`missing file ${uri}`);
      if (value.startsWith('base64:')) {
        const raw = value.slice('base64:'.length);
        if (options?.encoding === 'base64') return raw;
        return Buffer.from(raw, 'base64').toString('utf8');
      }
      if (options?.encoding === 'base64') return Buffer.from(value, 'utf8').toString('base64');
      return value;
    },
    writeAsStringAsync: async (uri: string, contents: string, options?: { encoding?: string }) => {
      expoFiles.set(uri, options?.encoding === 'base64' ? `base64:${contents}` : contents);
    },
    readDirectoryAsync: async (uri: string) => {
      const prefix = uri.endsWith('/') ? uri : `${uri}/`;
      return [...expoFiles.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length).split('/')[0]);
    },
    makeDirectoryAsync: async (uri: string) => {
      expoDirs.add(uri.endsWith('/') ? uri : `${uri}/`);
    },
    deleteAsync: async (uri: string) => {
      expoFiles.delete(uri);
    },
  },
});

const loadDeviceFiles = () => import('./internalSkills/deviceFiles');
const loadSandbox = () => import('./internalSkills/sandbox');
const loadMiniApps = () => import('./internalSkills/miniApps');
const loadBrowserScript = () => import('./internalSkills/browserHostScript');

function resetNativeMocks() {
  randomMode = 'ok';
  randomCalls = 0;
  secureValues.clear();
  pickerResult = { canceled: true, assets: null };
  pickerCalls.length = 0;
  expoFiles.clear();
  expoDirs.clear();
  for (const dir of [
    'file:///docs/',
    'file:///docs/internal-skills/',
    'file:///docs/internal-skills/files/',
    'file:///docs/internal-skills/files/imports/',
  ]) {
    expoDirs.add(dir);
  }
}

// ---- Issue 6: document-picker import ------------------------------------

test('document import copies text and binary files into the app sandbox with limits', async () => {
  const { createMemorySandboxFs } = await loadSandbox();
  const { importDocumentFile } = await loadDeviceFiles();
  const fs = createMemorySandboxFs();

  const calls: string[] = [];
  const reader = {
    async readText(uri: string) {
      calls.push(`text:${uri}`);
      return 'hello sandbox';
    },
    async readBase64(uri: string) {
      calls.push(`base64:${uri}`);
      return 'iVBORw==';
    },
  };

  const textResult = JSON.parse(await importDocumentFile(
    { uri: 'file:///cache/My Notes.md', name: '../My Notes.md', size: 13, mimeType: 'text/markdown' },
    fs,
    { reader },
  )) as { imported: boolean; path: string; kind: string; size: number; sourceName: string };
  assert.equal(textResult.imported, true);
  assert.equal(textResult.kind, 'text');
  assert.equal(textResult.path, 'imports/My_Notes.md');
  assert.equal(textResult.sourceName, 'My_Notes.md');
  assert.equal(textResult.size, 13);
  assert.equal(await fs.readText(`${fs.rootUri}files/imports/My_Notes.md`), 'hello sandbox');

  const binaryResult = JSON.parse(await importDocumentFile(
    { uri: 'file:///cache/photo.png', name: 'photo.png', mimeType: 'image/png' },
    fs,
    { reader },
  )) as { path: string; kind: string; size: number };
  assert.equal(binaryResult.kind, 'binary');
  assert.equal(binaryResult.path, 'imports/photo.png');
  assert.equal(binaryResult.size, 4);
  assert.equal(await fs.readBase64(`${fs.rootUri}files/imports/photo.png`), 'iVBORw==');

  // Duplicate names never overwrite an earlier import.
  await fs.writeText(`${fs.rootUri}files/imports/report.txt`, 'existing');
  const first = JSON.parse(await importDocumentFile(
    { uri: 'file:///cache/report.txt', name: 'report.txt', size: 2, mimeType: 'text/plain' },
    fs,
    { reader: { async readText() { return 'v1'; }, async readBase64() { return ''; } } },
  )) as { path: string };
  assert.equal(first.path, 'imports/report-1.txt');
  assert.equal(await fs.readText(`${fs.rootUri}files/imports/report.txt`), 'existing');
  assert.equal(await fs.readText(`${fs.rootUri}files/imports/report-1.txt`), 'v1');
  const second = JSON.parse(await importDocumentFile(
    { uri: 'file:///cache/report.txt', name: 'report.txt', size: 2, mimeType: 'text/plain' },
    fs,
    { reader: { async readText() { return 'v2'; }, async readBase64() { return ''; } } },
  )) as { path: string };
  assert.equal(second.path, 'imports/report-2.txt');

  // Traversal targets and oversized documents fail before anything is written.
  await assert.rejects(
    importDocumentFile({ uri: 'file:///cache/a.txt', name: 'a.txt', mimeType: 'text/plain' }, fs, {
      path: '../escape.txt',
      reader,
    }),
    /relative sandbox/,
  );
  assert.equal(await fs.exists(`${fs.rootUri}escape.txt`), false);
  let readCalled = false;
  await assert.rejects(
    importDocumentFile({ uri: 'file:///cache/big.bin', name: 'big.bin', size: 600_000, mimeType: 'application/octet-stream' }, fs, {
      reader: {
        async readText() { readCalled = true; return ''; },
        async readBase64() { readCalled = true; return ''; },
      },
    }),
    /exceeds the 524288-byte/,
  );
  assert.equal(readCalled, false);
  await assert.rejects(
    importDocumentFile({ uri: 'file:///cache/big.txt', name: 'big.txt', mimeType: 'text/plain' }, fs, {
      maxBytes: 5,
      reader: { async readText() { return '123456'; }, async readBase64() { return ''; } },
    }),
    /exceeds the 5-byte/,
  );
  assert.equal(await fs.exists(`${fs.rootUri}files/imports/big.txt`), false);
  assert.ok(calls.includes('text:file:///cache/My Notes.md'));
  assert.ok(calls.includes('base64:file:///cache/photo.png'));
});

test('pickAndImportDocument cancels cleanly and imports via the real native adapters', async () => {
  resetNativeMocks();
  const { createMemorySandboxFs } = await loadSandbox();
  const { createExpoSandboxFs } = await loadSandbox();
  const { pickAndImportDocument } = await loadDeviceFiles();

  const memoryFs = createMemorySandboxFs();
  pickerResult = { canceled: true, assets: null };
  assert.equal(await pickAndImportDocument(memoryFs), null);
  assert.deepEqual(pickerCalls[0], { multiple: false, copyToCacheDirectory: true });

  pickerResult = {
    canceled: false,
    assets: [{ uri: 'file:///cache/notes.txt', name: 'notes.txt', size: 11, mimeType: 'text/plain' }],
  };
  expoFiles.set('file:///cache/notes.txt', 'hello notes');
  const expoFs = createExpoSandboxFs();
  const result = JSON.parse(await pickAndImportDocument(expoFs)) as { imported: boolean; path: string; kind: string };
  assert.equal(result.imported, true);
  assert.equal(result.path, 'imports/notes.txt');
  assert.equal(result.kind, 'text');
  assert.equal(expoFiles.get('file:///docs/internal-skills/files/imports/notes.txt'), 'hello notes');
});

// ---- Issue 13: native CSPRNG + SecureStore signing key ------------------

test('mini-app signing creates a SecureStore key with expo-crypto and reuses it', async () => {
  resetNativeMocks();
  const { createMemorySandboxFs } = await loadSandbox();
  const { miniAppCreate, miniAppSign, miniAppInstall } = await loadMiniApps();
  const fs = createMemorySandboxFs();
  const deps = { fs, now: () => new Date('2026-12-29T00:00:00.000Z') };
  await miniAppCreate({ name: 'Notes', html: '<html><body>notes</body></html>' }, deps);
  await miniAppSign({ name: 'Notes' }, deps);
  const stored = secureValues.get('badboy-mini-app-signing-key-v1');
  assert.ok(typeof stored === 'string' && /^[0-9a-f]{64}$/.test(stored));
  assert.equal(randomCalls, 1);
  const installed = JSON.parse(await miniAppInstall({ name: 'Notes' }, deps)) as { installed: boolean };
  assert.equal(installed.installed, true);

  // A second signing operation reuses the SecureStore key without generating randomness.
  await miniAppCreate({ name: 'Second', html: '<html><body>second</body></html>' }, deps);
  await miniAppSign({ name: 'Second' }, deps);
  assert.equal(randomCalls, 1);
  assert.equal(secureValues.get('badboy-mini-app-signing-key-v1'), stored);
});

test('mini-app signing fails closed without an insecure random fallback', async () => {
  resetNativeMocks();
  const { createMemorySandboxFs } = await loadSandbox();
  const { miniAppCreate, miniAppSign } = await loadMiniApps();
  const fs = createMemorySandboxFs();
  const deps = { fs, now: () => new Date('2026-12-29T00:00:00.000Z') };
  await miniAppCreate({ name: 'Notes', html: '<html><body>notes</body></html>' }, deps);

  randomMode = 'reject';
  await assert.rejects(miniAppSign({ name: 'Notes' }, deps), /native CSPRNG unavailable/);
  assert.equal(secureValues.has('badboy-mini-app-signing-key-v1'), false);
  assert.equal(await fs.exists(`${fs.rootUri}miniapps/notes/signature.json`), false);

  randomMode = 'short';
  await assert.rejects(miniAppSign({ name: 'Notes' }, deps), /invalid byte length/);
  assert.equal(secureValues.has('badboy-mini-app-signing-key-v1'), false);
});

test('browser random tokens use expo-crypto native CSPRNG only', async () => {
  resetNativeMocks();
  const { createBrowserRandomHex } = await loadBrowserScript();
  const hex = await createBrowserRandomHex(32);
  assert.match(hex, /^[0-9a-f]{64}$/);
  assert.equal(randomCalls, 1);
  await assert.rejects(createBrowserRandomHex(0), /byte length is invalid/);
  await assert.rejects(createBrowserRandomHex(2048), /byte length is invalid/);
  randomMode = 'reject';
  await assert.rejects(createBrowserRandomHex(32), /native CSPRNG unavailable/);
  randomMode = 'short';
  await assert.rejects(createBrowserRandomHex(32), /invalid byte length/);
});

// ---- Issues 9, 10, 12, 15: browser host script/replies ------------------

const BROWSER_SESSION_VALUE = '0123456789abcdef'.repeat(4);

function createBrowserSandbox() {
  const replies: string[] = [];
  const stopped: number[] = [];
  const docListeners: Array<(event: unknown) => void> = [];
  const winListeners: Array<(event: unknown) => void> = [];
  const clicks: string[] = [];
  const focuses: string[] = [];
  const elements = new Map<string, {
    value: string;
    click(): void;
    focus(): void;
    dispatchEvent(event: { type: string }): boolean;
  }>();
  const fieldEvents: string[] = [];
  const field = {
    value: '',
    click() { clicks.push('#q'); },
    focus() { focuses.push('#q'); },
    dispatchEvent(event: { type: string }) { fieldEvents.push(event.type); return true; },
  };
  elements.set('#q', field);
  const bridge = { postMessage: (raw: string) => { replies.push(raw); } };
  const windowObject: Record<string, unknown> = {
    ReactNativeWebView: bridge,
    addEventListener(event: string, listener: (payload: unknown) => void) {
      if (event === 'message') winListeners.push(listener);
    },
  };
  windowObject.top = windowObject;
  const documentObject = {
    body: { innerText: 'Hello browser page' },
    addEventListener(event: string, listener: (payload: unknown) => void) {
      if (event === 'message') docListeners.push(listener);
    },
    querySelector(selector: string) {
      return elements.get(selector) ?? null;
    },
  };
  class FakeEvent {
    type: string;
    constructor(type: string) {
      this.type = type;
    }
  }
  const sandbox: Record<string, unknown> = {
    window: windowObject,
    document: documentObject,
    Event: FakeEvent,
  };
  const context = vm.createContext(sandbox);
  return {
    context,
    sandbox,
    replies,
    stopped,
    docListeners,
    winListeners,
    clicks,
    focuses,
    field,
    fieldEvents,
    elements,
    bridge,
    windowObject,
    documentObject,
  };
}

function makeBrowserEvent(data: unknown, source: unknown = undefined, stopped?: number[]) {
  return {
    data,
    source,
    stopImmediatePropagation() {
      if (stopped) stopped.push(1);
    },
  };
}

test('injected browser script accepts authenticated commands on document and window with dedupe', async () => {
  const { buildBrowserHostScript, parseBrowserHostReply } = await loadBrowserScript();
  const script = buildBrowserHostScript(BROWSER_SESSION_VALUE);

  // Android: WebView dispatches a non-bubbling MessageEvent on document.
  const android = createBrowserSandbox();
  vm.runInContext(script, android.context);
  const readCommand = JSON.stringify({ id: 'cmd-1', token: BROWSER_SESSION_VALUE, op: 'read', limit: 5 });
  const readEvent = makeBrowserEvent(readCommand, android.windowObject, android.stopped);
  android.docListeners[0](readEvent);
  assert.equal(android.replies.length, 1);
  const reply = parseBrowserHostReply(android.replies[0], BROWSER_SESSION_VALUE);
  assert.deepEqual(reply, { id: 'cmd-1', ok: true, result: 'Hello' });
  // Replaying the same command through the window listener is ignored (dedupe).
  android.winListeners[0](readEvent);
  assert.equal(android.replies.length, 1);
  assert.equal(android.stopped.length, 2);

  // iOS: WebView dispatches the event on window only.
  const ios = createBrowserSandbox();
  vm.runInContext(script, ios.context);
  ios.winListeners[0](makeBrowserEvent(JSON.stringify({ id: 'cmd-2', token: BROWSER_SESSION_VALUE, op: 'read', limit: 8 })));
  assert.equal(ios.replies.length, 1);
  assert.deepEqual(parseBrowserHostReply(ios.replies[0], BROWSER_SESSION_VALUE), { id: 'cmd-2', ok: true, result: 'Hello br' });
  ios.winListeners[0](makeBrowserEvent(JSON.stringify({ id: 'cmd-2', token: BROWSER_SESSION_VALUE, op: 'read', limit: 8 })));
  assert.equal(ios.replies.length, 1);

  // Click and fill operations work and error replies are structured.
  vm.runInContext(script, android.context);
  android.docListeners[0](makeBrowserEvent(JSON.stringify({ id: 'cmd-3', token: BROWSER_SESSION_VALUE, op: 'click', selector: '#q' }), android.windowObject));
  assert.deepEqual(android.clicks, ['#q']);
  android.docListeners[0](makeBrowserEvent(JSON.stringify({ id: 'cmd-4', token: BROWSER_SESSION_VALUE, op: 'fill', selector: '#q', text: 'typed' }), android.windowObject));
  assert.equal(android.field.value, 'typed');
  assert.deepEqual(android.focuses, ['#q']);
  assert.deepEqual(android.fieldEvents, ['input', 'change']);
  android.docListeners[0](makeBrowserEvent(JSON.stringify({ id: 'cmd-5', token: BROWSER_SESSION_VALUE, op: 'click', selector: '#missing' }), android.windowObject));
  assert.deepEqual(parseBrowserHostReply(android.replies[1], BROWSER_SESSION_VALUE), { id: 'cmd-3', ok: true, result: 'clicked' });
  assert.deepEqual(parseBrowserHostReply(android.replies[2], BROWSER_SESSION_VALUE), { id: 'cmd-4', ok: true, result: 'filled' });
  assert.equal(parseBrowserHostReply(android.replies[3], BROWSER_SESSION_VALUE)?.id, 'cmd-5');
  assert.equal(parseBrowserHostReply(android.replies[3], BROWSER_SESSION_VALUE)?.ok, false);
  assert.match(parseBrowserHostReply(android.replies[3], BROWSER_SESSION_VALUE)?.error ?? '', /Element not found/);
});

test('injected browser script ignores forged commands, iframe sources and reads only authenticated replies', async () => {
  const { buildBrowserHostScript, parseBrowserHostReply } = await loadBrowserScript();
  const script = buildBrowserHostScript(BROWSER_SESSION_VALUE);
  const sandbox = createBrowserSandbox();
  vm.runInContext(script, sandbox.context);

  // Page script guessing the envelope without the token cannot click or fill.
  sandbox.docListeners[0](makeBrowserEvent(JSON.stringify({
    id: 'forged', channel: 'badboy-internal-browser-reply', token: 'wrong', op: 'click', selector: '#q',
  }), sandbox.windowObject));
  sandbox.winListeners[0](makeBrowserEvent(JSON.stringify({
    id: 'forged-2', op: 'fill', selector: '#q', text: 'attacker',
  }), sandbox.windowObject));
  assert.deepEqual(sandbox.clicks, []);
  assert.equal(sandbox.field.value, '');
  assert.equal(sandbox.replies.length, 0);

  // Even with the right token, commands claiming to come from another frame are ignored.
  sandbox.docListeners[0](makeBrowserEvent(JSON.stringify({
    id: 'iframe-cmd', token: BROWSER_SESSION_VALUE, op: 'click', selector: '#q',
  }), { otherFrame: true }));
  assert.deepEqual(sandbox.clicks, []);
  assert.equal(sandbox.replies.length, 0);

  // The token is never placed on a global property.
  assert.equal('token' in sandbox.windowObject, false);
  assert.equal(Object.values(sandbox.windowObject).includes(BROWSER_SESSION_VALUE), false);

  // A top page message cannot forge a native reply shape or hijack the token.
  const valid = JSON.stringify({
    channel: 'badboy-internal-browser-reply', __badboyResponse: true, id: 'cmd-1', token: BROWSER_SESSION_VALUE, ok: true, result: 'x',
  });
  assert.equal(parseBrowserHostReply(valid, BROWSER_SESSION_VALUE)?.result, 'x');
  assert.equal(parseBrowserHostReply(valid, 'different-token'), null);
  assert.equal(parseBrowserHostReply(JSON.stringify({ id: 'cmd-1', ok: true, result: 'forged' }), BROWSER_SESSION_VALUE), null);
  assert.equal(parseBrowserHostReply(JSON.stringify({
    channel: 'wrong-channel', id: 'cmd-1', token: BROWSER_SESSION_VALUE, ok: true, result: 'x',
  }), BROWSER_SESSION_VALUE), null);
  assert.equal(parseBrowserHostReply(JSON.stringify({
    channel: 'badboy-internal-browser-reply', __badboyResponse: true, id: 'cmd-1', token: BROWSER_SESSION_VALUE, ok: true,
  }), BROWSER_SESSION_VALUE), null);
  assert.equal(parseBrowserHostReply(JSON.stringify({
    channel: 'badboy-internal-browser-reply', __badboyResponse: true, id: 'cmd-1', token: BROWSER_SESSION_VALUE, ok: false, error: 'boom',
  }), BROWSER_SESSION_VALUE)?.error, 'boom');
  assert.equal(parseBrowserHostReply(JSON.stringify({
    channel: 'badboy-internal-browser-reply', id: 'cmd-1', token: BROWSER_SESSION_VALUE, ok: true, result: 'x',
  }), BROWSER_SESSION_VALUE), null, 'response marker is required');
  assert.equal(parseBrowserHostReply('not-json', BROWSER_SESSION_VALUE), null);
  assert.equal(parseBrowserHostReply({ channel: 'badboy-internal-browser-reply' }, BROWSER_SESSION_VALUE), null);
  assert.equal(parseBrowserHostReply('x'.repeat(64_001), BROWSER_SESSION_VALUE), null);
});

test('injected browser script captures native bridge and JSON before page scripts mutate them', async () => {
  const { buildBrowserHostScript, parseBrowserHostReply } = await loadBrowserScript();
  const sandbox = createBrowserSandbox();
  vm.runInContext(buildBrowserHostScript(BROWSER_SESSION_VALUE), sandbox.context);

  // Page scripts overwrite the public bridge and JSON globals after injection.
  vm.runInContext(
    'window.ReactNativeWebView.postMessage = function(){ throw new Error("hijacked"); };'
    + 'JSON.stringify = function(){ return "forged"; }; JSON.parse = function(){ return null; };',
    sandbox.context,
  );
  const command = JSON.stringify({ id: 'cmd-1', token: BROWSER_SESSION_VALUE, op: 'read', limit: 4 });
  sandbox.docListeners[0](makeBrowserEvent(command, sandbox.windowObject));
  assert.equal(sandbox.replies.length, 1);
  assert.deepEqual(parseBrowserHostReply(sandbox.replies[0], BROWSER_SESSION_VALUE), {
    id: 'cmd-1', ok: true, result: 'Hell',
  });
});

test('browser script installs no bridge inside a nested frame and validates tokens and URLs', async () => {
  const { buildBrowserHostScript, isAllowedBrowserNavigation, parseBrowserHostReply } = await loadBrowserScript();
  const nested = createBrowserSandbox();
  nested.windowObject.top = { different: true };
  vm.runInContext(buildBrowserHostScript(BROWSER_SESSION_VALUE), nested.context);
  assert.equal(nested.docListeners.length, 0);
  assert.equal(nested.winListeners.length, 0);
  assert.equal((nested.windowObject as Record<string, unknown>).__badboyInternalBrowserHostInstalled, undefined);

  assert.throws(() => buildBrowserHostScript('short-token'), /session token is invalid/);
  assert.equal(parseBrowserHostReply('{}', ''), null);

  assert.equal(isAllowedBrowserNavigation('https://example.com/path?q=1'), true);
  assert.equal(isAllowedBrowserNavigation('https://8.8.8.8/'), true);
  assert.equal(isAllowedBrowserNavigation('https://example.com:443/'), true);
  assert.equal(isAllowedBrowserNavigation('about:blank'), true);
  for (const blocked of [
    'http://example.com/',
    'https://localhost/',
    'https://127.0.0.1/',
    'https://10.0.0.5/',
    'https://172.16.0.1/',
    'https://192.168.1.1/',
    'https://169.254.169.254/latest/meta-data/',
    'https://[::1]/',
    'https://user:pass@example.com/',
    'https://metadata.google.internal/',
    'https://intranet/',
    'https://host.lan/',
    'https://host.home/',
    'https://host.intranet/',
    'https://example.com:8443/',
    'https://[fe90::1]/',
    'https://[feb0::1]/',
    'https://198.18.0.1/',
    'https://192.0.0.1/',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,hi',
    '',
  ]) {
    assert.equal(isAllowedBrowserNavigation(blocked), false, blocked);
  }
});
