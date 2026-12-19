'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const rnBridge = require('rn-bridge');
const { evaluateTerminalCommandPolicy } = require('./terminal-policy.js');

const HOST = '127.0.0.1';
const PORT = 3000;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 30000;
const MAX_TIMEOUT_MS = 120000;

let server = null;
let expectedToken = null;
let busy = false;
let shuttingDown = false;

const dataDir = rnBridge.app.datadir();
const workspaceDir = path.join(dataDir, 'terminal-workspace');
fs.mkdirSync(workspaceDir, { recursive: true });

function log(message) {
  const line = `[terminal] ${message}`;
  console.log(line);
  try {
    rnBridge.channel.post('terminal-log', line);
  } catch {
    // React Native side may not be listening yet.
  }
}

function tokenMatches(candidate) {
  if (!expectedToken || typeof candidate !== 'string' || candidate.length === 0) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(expectedToken);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'Connection': 'close',
  });
  res.end(body);
}

function readBody(req, callback) {
  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      callback(new Error('request body too large'));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => callback(null, Buffer.concat(chunks).toString('utf8')));
  req.on('error', (err) => callback(err));
}

function resolveWorkspacePath(requested) {
  if (!requested) return workspaceDir;
  const resolved = path.resolve(workspaceDir, String(requested));
  if (resolved !== workspaceDir && !resolved.startsWith(workspaceDir + path.sep)) {
    return null;
  }
  return resolved;
}

function runCommand(payload, res) {
  const command = typeof payload.command === 'string' ? payload.command : '';
  if (!command.trim() || command.length > 4000) {
    sendJson(res, 400, { error: 'invalid command' });
    return;
  }
  const policy = evaluateTerminalCommandPolicy(command);
  if (!policy.allowed) {
    sendJson(res, 403, { error: policy.reason || 'command denied by policy' });
    return;
  }
  if (busy) {
    sendJson(res, 409, { error: 'terminal busy' });
    return;
  }
  const cwd = resolveWorkspacePath(payload.cwd);
  if (!cwd) {
    sendJson(res, 400, { error: 'cwd escapes workspace' });
    return;
  }
  let timeoutMs = Number(payload.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) timeoutMs = DEFAULT_TIMEOUT_MS;
  timeoutMs = Math.min(timeoutMs, MAX_TIMEOUT_MS);
  busy = true;
  // codeql[js/resource-exhaustion] timeoutMs is clamped to <= MAX_TIMEOUT_MS (120000) above before use; this loopback endpoint is owner-token authenticated and runs one child at a time (busy flag).
  const child = spawn('sh', ['-c', command], {
    cwd,
    env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: workspaceDir, TERM: 'dumb' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = Buffer.alloc(0);
  let stderr = Buffer.alloc(0);
  let truncated = false;
  const onChunk = (which) => (chunk) => {
    const current = which === 'out' ? stdout : stderr;
    if (current.length + chunk.length > MAX_OUTPUT_BYTES) {
      truncated = true;
      const remaining = MAX_OUTPUT_BYTES - current.length;
      if (remaining > 0) {
        const clipped = Buffer.concat([current, chunk.slice(0, remaining)]);
        if (which === 'out') stdout = clipped; else stderr = clipped;
      }
      return;
    }
    const next = Buffer.concat([current, chunk]);
    if (which === 'out') stdout = next; else stderr = next;
  };
  child.stdout.on('data', onChunk('out'));
  child.stderr.on('data', onChunk('err'));
  let settled = false;
  const timer = setTimeout(() => {
    if (settled) return;
    try { child.kill('SIGKILL'); } catch { /* ignore */ }
  }, timeoutMs);
  const finish = (exitCode, signal) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    busy = false;
    sendJson(res, 200, {
      exitCode: exitCode == null ? null : exitCode,
      signal: signal || null,
      stdout: stdout.toString('utf8'),
      stderr: stderr.toString('utf8'),
      truncated,
    });
  };
  child.on('error', (err) => finish(1, null));
  child.on('close', (code, signal) => finish(code, signal));
}

function shutdownServer(done) {
  if (shuttingDown) {
    if (done) done();
    return;
  }
  shuttingDown = true;
  expectedToken = null;
  const closing = server;
  server = null;
  if (!closing) {
    if (done) done();
    return;
  }
  closing.close(() => {
    log('http server stopped');
    if (done) done();
  });
  if (typeof closing.closeIdleConnections === 'function') {
    closing.closeIdleConnections();
  }
}

function startServer(token) {
  if (server) {
    log('terminal http server already running');
    return;
  }
  shuttingDown = false;
  expectedToken = typeof token === 'string' && token.length > 0 ? token : null;
  server = http.createServer((req, res) => {
    // /health is intentionally unauthenticated: it only reports that the
    // loopback listener is up. The readiness probe must never put the
    // long-lived terminal token on the wire just to learn that the port is
    // open — a stranger on the same device could otherwise harvest it.
    // /run still requires the token.
    if (req.method === 'GET' && req.url === '/health') {
      sendJson(res, 200, { ok: true, busy, port: PORT });
      return;
    }
    const tokenHeader = req.headers['x-badboy-terminal-token'];
    if (!tokenMatches(tokenHeader)) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    if (req.method === 'POST' && req.url === '/run') {
      readBody(req, (err, body) => {
        if (err) {
          sendJson(res, 400, { error: err.message });
          return;
        }
        let payload;
        try {
          payload = JSON.parse(body || '{}');
        } catch {
          sendJson(res, 400, { error: 'invalid JSON body' });
          return;
        }
        runCommand(payload, res);
      });
      return;
    }
    sendJson(res, 404, { error: 'not found' });
  });
  server.on('error', (err) => {
    log(`http server error: ${err.message}`);
    server = null;
  });
  server.listen(PORT, HOST, () => {
    log(`terminal http server listening on http://${HOST}:${PORT}/run`);
    try {
      rnBridge.channel.post('terminal-ready', { port: PORT });
    } catch { /* listener optional */ }
  });
}

rnBridge.channel.on('terminal-control', (payload) => {
  if (!payload || typeof payload !== 'object') return;
  if (payload.action === 'start') {
    startServer(payload.token);
  } else if (payload.action === 'stop') {
    shutdownServer();
  }
});

rnBridge.channel.on('message', (msg) => {
  const type = typeof msg === 'string' ? 'string' : Array.isArray(msg) ? 'array' : typeof msg;
  const length = typeof msg === 'string' ? msg.length : 0;
  log(`message from react native: type=${type} length=${length}`);
});

log('badboy terminal node project loaded');
rnBridge.channel.send('Node was initialized.');
