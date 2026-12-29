import assert from 'node:assert/strict';
import test from 'node:test';

import {
  analyzePackageBytes,
  base64Decode,
  base64Encode,
  browserController,
  createBrowserController,
  createInternalDeviceDispatcher,
  createMemorySandboxFs,
  encodePetGif,
  encodePetPng,
  generatePet,
  hmacSha256Hex,
  inspectPackageFile,
  listDeviceFiles,
  miniAppCreate,
  miniAppInstall,
  miniAppRun,
  miniAppSign,
  miniAppValidate,
  pollInternalSkillJobOnce,
  readDeviceFile,
  renderPetSvg,
  selectPetPack,
  sha256Hex,
  validateRelativePath,
  type BrowserHostAdapter,
  type InternalJobPollerDependencies,
} from './internalSkills';

test('hash and encoding helpers match standard test vectors', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(
    hmacSha256Hex('key', 'The quick brown fox jumps over the lazy dog'),
    'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8',
  );
  const encoded = base64Encode(Uint8Array.from([0, 1, 2, 250, 251, 252, 253, 254, 255]));
  assert.deepEqual([...base64Decode(encoded)], [0, 1, 2, 250, 251, 252, 253, 254, 255]);
});

test('sandbox paths reject traversal and absolute paths', () => {
  assert.equal(validateRelativePath('notes/todo.md'), 'notes/todo.md');
  assert.equal(validateRelativePath('', { allowEmpty: true }), '');
  for (const bad of ['/etc/passwd', '../secret', 'a/../../b', 'a\\b', 'bad name.txt', 'a//b', '.']) {
    assert.throws(() => validateRelativePath(bad), bad);
  }
});

test('device file listing and reading stay sandboxed and bounded', async () => {
  const fs = createMemorySandboxFs();
  await fs.writeText(`${fs.rootUri}files/notes/todo.md`, 'hello sandbox');
  const listed = JSON.parse(await listDeviceFiles({ path: 'notes' }, fs)) as {
    entries: Array<{ name: string; type: string; size: number }>;
    count: number;
  };
  assert.equal(listed.count, 1);
  assert.equal(listed.entries[0].name, 'todo.md');
  assert.equal(listed.entries[0].type, 'file');
  assert.equal(listed.entries[0].size, 'hello sandbox'.length);

  const read = JSON.parse(await readDeviceFile({ path: 'notes/todo.md', max_chars: 5 }, fs)) as {
    content: string; truncated: boolean; size: number;
  };
  assert.equal(read.content, 'hello');
  assert.equal(read.truncated, true);
  assert.equal(read.size, 13);
  await assert.rejects(readDeviceFile({ path: '../escape' }, fs), /relative sandbox/);
});

test('browser controller validates URLs and requires an attached WebView host', async () => {
  const controller = createBrowserController();
  await assert.rejects(controller.open('http://example.com'), /https/);
  await assert.rejects(controller.open('https://127.0.0.1/admin'), /private|blocked/i);
  await assert.rejects(controller.open('https://localhost/x'), /local\/private/);
  await assert.rejects(controller.open('https://169.254.169.254/latest'), /private|blocked/i);
  await assert.rejects(controller.open('https://example.com/page'), /not attached/);

  const calls: string[] = [];
  const adapter: BrowserHostAdapter = {
    async load(url) { calls.push(`load:${url}`); },
    async read(max) { calls.push(`read:${max}`); return 'Page text'; },
    async click(selector) { calls.push(`click:${selector}`); },
    async fill(selector, text) { calls.push(`fill:${selector}=${text}`); },
  };
  controller.attach(adapter);
  const opened = JSON.parse(await controller.open('https://example.com/page'));
  assert.equal(opened.opened, true);
  assert.match(JSON.parse(await controller.read(20)).text, /Page text/);
  await controller.click('#go');
  await controller.fill('#name', 'Badboy');
  assert.deepEqual(calls, [
    'load:https://example.com/page',
    'read:20',
    'click:#go',
    'fill:#name=Badboy',
  ]);
  await assert.rejects(controller.screenshot(), /not available/);
  controller.detach(adapter);
  await assert.rejects(controller.read(10), /not attached/);
  assert.equal(browserController.isAttached(), false);
});

test('mini-app sandbox: create, validate, sign, tamper detection, install and run', async () => {
  const fs = createMemorySandboxFs();
  const deps = {
    fs,
    getSigningKey: async () => 'device-held-test-key-for-unit-test-only',
    now: () => new Date('2026-12-29T00:00:00.000Z'),
  };
  const created = JSON.parse(await miniAppCreate({ name: 'My Notes', description: 'Local notes' }, deps));
  assert.equal(created.created, true);
  assert.equal(created.version, 1);
  assert.match(created.path, /^miniapps\/my-notes\//);

  const validated = JSON.parse(await miniAppValidate({ name: 'My Notes' }, deps));
  assert.equal(validated.valid, true);
  assert.equal(validated.signed, false);

  const bad = JSON.parse(await miniAppValidate({
    name: 'My Notes',
    html: '<html><body><script src="https://evil.example/x.js"></script></body></html>',
  }, deps));
  assert.equal(bad.valid, false);
  assert.match(bad.errors.join(' '), /Remote script sources/);

  await assert.rejects(miniAppInstall({ name: 'My Notes' }, deps), /signed before installation/);
  const signed = JSON.parse(await miniAppSign({ name: 'My Notes' }, deps));
  assert.equal(signed.signed, true);
  assert.equal(signed.algorithm, 'HMAC-SHA256');
  const installed = JSON.parse(await miniAppInstall({ name: 'My Notes' }, deps));
  assert.equal(installed.installed, true);
  assert.equal(installed.scope, 'badboy-mini-app-sandbox');
  const registry = JSON.parse(await fs.readText(`${fs.rootUri}miniapps/registry.json`)) as Record<string, { name: string }>;
  assert.equal(registry['my-notes'].name, 'My Notes');

  const run = JSON.parse(await miniAppRun({ name: 'My Notes' }, deps));
  assert.equal(run.status, 'preview-ready');
  assert.equal(run.signed, true);

  // Changing the HTML after signing makes the digest/signature invalid.
  await fs.writeText(`${fs.rootUri}miniapps/my-notes/index.html`, '<html><body>changed</body></html>');
  await assert.rejects(miniAppInstall({ name: 'My Notes' }, deps), /changed after signing/);
});

test('pet pack generates valid SVG, PNG and GIF assets and selects an active pack', async () => {
  const fs = createMemorySandboxFs();
  const deps = { fs, now: () => new Date('2026-12-29T00:00:00.000Z') };
  const grid = '.#.\n#.#\n.#.';

  assert.match(renderPetSvg('Dot', grid.split('\n'), ['#00d9ff']), /^<svg [^>]+viewBox="0 0 3 3"/);
  const svg = JSON.parse(await generatePet({ name: 'Dot', grid, format: 'svg' }, deps));
  assert.equal(svg.format, 'svg');
  assert.equal(svg.width, 3);
  assert.match(await fs.readText(`${fs.rootUri}pets/dot/asset.svg`), /<svg /);

  const png = JSON.parse(await generatePet({ name: 'Dot PNG', grid, format: 'png' }, deps));
  assert.equal(png.format, 'png');
  const pngBase64 = await fs.readBase64(`${fs.rootUri}pets/dot-png/asset.png`);
  const pngBytes = base64Decode(pngBase64);
  assert.deepEqual([...pngBytes.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(new TextDecoder().decode(pngBytes.slice(12, 16)), 'IHDR');
  assert.equal(new TextDecoder().decode(pngBytes.slice(-8, -4)), 'IEND');

  const gif = JSON.parse(await generatePet({ name: 'Dot GIF', grid, format: 'gif' }, deps));
  assert.equal(gif.format, 'gif');
  const gifBytes = base64Decode(await fs.readBase64(`${fs.rootUri}pets/dot-gif/asset.gif`));
  assert.equal(new TextDecoder().decode(gifBytes.slice(0, 6)), 'GIF89a');
  assert.equal(gifBytes[gifBytes.length - 1], 0x3b);

  // Direct encoders expose the same valid container headers.
  const directPng = base64Decode(encodePetPng(grid.split('\n'), ['#ff0000']));
  assert.deepEqual([...directPng.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  const directGif = base64Decode(encodePetGif(grid.split('\n'), ['#ff0000']));
  assert.equal(new TextDecoder().decode(directGif.slice(0, 6)), 'GIF89a');

  const selected = JSON.parse(await selectPetPack({ name: 'Dot' }, deps));
  assert.equal(selected.selected, true);
  assert.match(await fs.readText(`${fs.rootUri}pets/active.json`), /"name":\s*"Dot"/);
  await assert.rejects(selectPetPack({ name: 'Missing' }, deps), /not found/);
});

test('device package inspection reports static signals and redacts secrets', async () => {
  const fs = createMemorySandboxFs();
  const fakeSecret = ['should', 'not', 'leak'].join('-');
  const fakeAssignment = `${['api', 'key'].join('_')}=${fakeSecret}`;
  const sample = [
    'AndroidManifest.xml classes.dex libflutter.so assets/index.android.bundle',
    'android:debuggable="true"',
    fakeAssignment,
  ].join('\n');
  const bytes = Uint8Array.from([...sample].map((char) => char.charCodeAt(0)));
  await fs.writeBase64(`${fs.rootUri}files/pkg/package.txt`, base64Encode(bytes));
  const report = JSON.parse(await inspectPackageFile({ path: 'pkg/package.txt', kind: 'manifest' }, fs));
  assert.equal(report.kind, 'manifest');
  assert.equal(report.fileBytes, bytes.length);
  assert.match(report.sha256, /^[0-9a-f]{64}$/);
  assert.ok(report.frameworks.includes('Flutter'));
  assert.ok(report.frameworks.includes('Android'));
  assert.ok(report.riskSignals.includes('Debuggable flag present'));
  assert.equal(report.sampleStrings.some((line: string) => line.includes(fakeSecret)), false);
  const direct = analyzePackageBytes(bytes, 'raw', 'raw.bin');
  assert.ok(direct.limitations.length > 0);
});

test('internal device job poller runs handlers, posts bounded results and handles failures', async () => {
  const posted: Array<{ id: string; ok: boolean; output?: string; error?: string }> = [];
  const base: InternalJobPollerDependencies = {
    fetchNextJob: async () => ({ id: 'j1', skillId: 'file_management', tool: 'device_read_file', args: { path: 'a.txt' } }),
    postJobResult: async (id, result) => { posted.push({ id, ...result }); },
    dispatch: async () => ({ output: 'ok-output' }),
  };
  assert.equal(await pollInternalSkillJobOnce(base), 'ran');
  assert.deepEqual(posted[0], { id: 'j1', ok: true, output: 'ok-output' });

  assert.equal(await pollInternalSkillJobOnce({ ...base, fetchNextJob: async () => null }), 'idle');
  assert.equal(await pollInternalSkillJobOnce({ ...base, isEnabled: () => false }), 'idle');
  assert.equal(await pollInternalSkillJobOnce({ ...base, hasOwnerToken: async () => false }), 'idle');

  posted.length = 0;
  const failed = await pollInternalSkillJobOnce({
    ...base,
    dispatch: async () => { throw new Error('device offline'); },
  });
  assert.equal(failed, 'error');
  assert.deepEqual(posted[0], { id: 'j1', ok: false, error: 'device offline' });

  posted.length = 0;
  const alreadyDone = await pollInternalSkillJobOnce({
    ...base,
    postJobResult: async () => { throw new Error('Internal skill job already finished.'); },
  });
  assert.equal(alreadyDone, 'ran');

  // Oversized handler output is truncated before posting.
  posted.length = 0;
  await pollInternalSkillJobOnce({ ...base, dispatch: async () => ({ output: 'x'.repeat(80_000) }) });
  assert.equal(posted[0].output?.length, 60_000);
});

test('device dispatcher routes only registered device-backed internal tools', async () => {
  const fs = createMemorySandboxFs();
  const controller = createBrowserController();
  const calls: string[] = [];
  controller.attach({
    async load(url) { calls.push(`load:${url}`); },
    async read() { calls.push('read'); return 'text'; },
    async click(selector) { calls.push(`click:${selector}`); },
    async fill(selector, text) { calls.push(`fill:${selector}:${text}`); },
  });
  const dispatch = createInternalDeviceDispatcher({
    fs,
    browser: controller,
    signingKey: async () => 'device-held-test-key',
  });
  const list = await dispatch('file_management', 'device_list_files', { path: '' });
  assert.match(list.output, /"entries":\[\]/);
  const open = await dispatch('browser_control', 'browser_open', { url: 'https://example.com/x' });
  assert.match(open.output, /"opened":true/);
  assert.match(await dispatch('browser_control', 'browser_fill', { selector: '#q', text: 'hi' }).then((r) => r.output), /"filled":true/);
  await assert.rejects(dispatch('file_management', 'write', {}), /Unsupported internal device tool/);
  await assert.rejects(dispatch('unknown', 'tool', {}), /Unsupported internal device tool/);
  assert.deepEqual(calls, ['load:https://example.com/x', 'fill:#q:hi']);
});
