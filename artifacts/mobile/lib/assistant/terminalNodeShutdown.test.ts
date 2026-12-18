import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createRealHttpServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import * as realCrypto from 'node:crypto';
import * as realFs from 'node:fs';
import * as realPath from 'node:path';

type ChannelHandler = (payload: unknown) => void;
type FakeChild = EventEmitter & {
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: (signal?: string) => void;
};

const scriptPath = fileURLToPath(
  new URL('../../nodejs-assets/nodejs-project/badboy-terminal.js', import.meta.url),
);
const policyPath = fileURLToPath(
  new URL('../../nodejs-assets/nodejs-project/terminal-policy.js', import.meta.url),
);
const nodeRequire = createRequire(import.meta.url);

function waitFor(predicate: () => boolean, attempts = 200): Promise<void> {
  return new Promise((resolve, reject) => {
    let remaining = attempts;
    const check = () => {
      if (predicate()) {
        resolve();
        return;
      }
      remaining -= 1;
      if (remaining <= 0) {
        reject(new Error('timed out waiting for terminal runtime state'));
        return;
      }
      setTimeout(check, 5);
    };
    check();
  });
}

function loadTerminalRuntime(dataDir: string) {
  const handlers = new Map<string, ChannelHandler>();
  const posted: string[] = [];
  const logs: string[] = [];
  const spawned: FakeChild[] = [];
  let createdServer: Server | null = null;
  let readyResolve: ((value: unknown) => void) | null = null;
  const ready = new Promise<unknown>((resolve) => { readyResolve = resolve; });

  const httpProxy = {
    createServer(handler: Parameters<typeof createRealHttpServer>[0]) {
      const server = createRealHttpServer(handler);
      createdServer = server;
      const originalListen = server.listen.bind(server);
      server.listen = ((_port?: number, _host?: string, callback?: () => void) => {
        return originalListen(0, '127.0.0.1', callback);
      }) as Server['listen'];
      return server;
    },
  };

  const fakeSpawn = () => {
    const child = new EventEmitter() as FakeChild;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    spawned.push(child);
    return child;
  };

  const fakeRequire = (id: string): unknown => {
    switch (id) {
      case 'http': return httpProxy;
      case 'fs': return realFs;
      case 'path': return realPath;
      case 'crypto': return realCrypto;
      case 'child_process': return { spawn: fakeSpawn };
      case './terminal-policy.js': return nodeRequire(policyPath) as unknown;
      case 'rn-bridge':
        return {
          app: { datadir: () => dataDir },
          channel: {
            on(event: string, handler: ChannelHandler) {
              handlers.set(event, handler);
            },
            post(event: string, payload: unknown) {
              posted.push(event);
              if (event === 'terminal-ready') readyResolve?.(payload);
            },
            send(message: unknown) {
              posted.push(`send:${String(message)}`);
            },
          },
        };
      default:
        throw new Error(`unexpected module requested: ${id}`);
    }
  };

  const source = readFileSync(scriptPath, 'utf8');
  const sandbox = {
    require: fakeRequire,
    module: { exports: {} },
    exports: {},
    __dirname: path.dirname(scriptPath),
    __filename: scriptPath,
    Buffer,
    console: { log: (...args: unknown[]) => logs.push(args.map(String).join(' ')) },
    process,
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(source, sandbox, { filename: scriptPath });

  return {
    handlers,
    logs,
    posted,
    spawned,
    ready,
    getServer: () => createdServer,
  };
}

test('stopping the terminal runtime lets an active job finish and return its final result', async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'badboy-terminal-'));
  mkdirSync(path.join(dataDir, 'terminal-workspace'), { recursive: true });
  const runtime = loadTerminalRuntime(dataDir);

  try {
    const control = runtime.handlers.get('terminal-control');
    assert.ok(control, 'terminal-control handler must be registered');
    control({ action: 'start', token: 'test-token' });
    await runtime.ready;

    const server = runtime.getServer();
    assert.ok(server, 'terminal HTTP server must be created');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const port = address.port;

    const pendingResponse = fetch(`http://127.0.0.1:${port}/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-badboy-terminal-token': 'test-token',
      },
      body: JSON.stringify({ command: 'echo hello', timeoutMs: 5000 }),
    });
    await waitFor(() => runtime.spawned.length === 1);

    let settled = false;
    void pendingResponse.then(
      () => { settled = true; },
      () => { settled = true; },
    );

    // Notification Exit / Stop arrives while the shell job is still running.
    control({ action: 'stop' });
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
    assert.equal(settled, false, 'active job response must stay open while shutting down');

    const child = runtime.spawned[0];
    child.stdout.emit('data', Buffer.from('hello\n'));
    child.emit('close', 0, null);

    const response = await pendingResponse;
    assert.equal(response.status, 200);
    const payload = await response.json() as {
      exitCode: number | null;
      stdout: string;
      stderr: string;
    };
    assert.equal(payload.exitCode, 0);
    assert.equal(payload.stdout, 'hello\n');
    assert.equal(payload.stderr, '');
    assert.ok(
      runtime.logs.some((line) => line.includes('terminal http server stopped')),
      'server should finish closing after the active response ends',
    );
    await assert.rejects(
      fetch(`http://127.0.0.1:${port}/health`, {
        headers: { 'x-badboy-terminal-token': 'test-token' },
      }),
      'a stopped terminal server must not serve further requests',
    );
  } finally {
    const server = runtime.getServer();
    if (server) {
      server.closeAllConnections();
      if (server.listening) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
    rmSync(dataDir, { recursive: true, force: true });
  }
});
