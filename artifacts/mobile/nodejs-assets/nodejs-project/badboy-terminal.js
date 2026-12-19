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
    // No keep-alive sockets survive a response, so shutdown can wait for the
    // one in-flight job response without leaving idle connections behind.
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
    sendJson(res, 400, { error: 'command is required (max 4000 chars)' });
    return;
  }
  // The policy is synchronous and returns a structured result
  // ({ allowed: true } | { allowed: false, reason }); it never returns a
  // Promise. Fail closed on any unexpected shape or throw so a policy
  // regression can never become an allow-by-default bypass here.
  let policy = null;
  try {
    policy = evaluateTerminalCommandPolicy(command);
  } catch {
    policy = null;
  }
  if (!policy || policy.allowed !== true) {
    const reason = (policy && typeof policy.reason === 'string' && policy.reason) || 'command policy check failed';
    log(`run rejected by security policy: ${reason}`);
    sendJson(res, 403, { error: `command rejected by terminal security policy: ${reason}` });
    return;
  }
  if (shuttingDown) {
    sendJson(res, 503, { error: 'terminal is shutting down' });
    return;
  }
  if (busy) {
    sendJson(res, 409, { error: 'terminal is busy' });
    return;
  }
  const cwd = resolveWorkspacePath(payload.cwd);
  if (!cwd) {
    sendJson(res, 400, { error: 'cwd must stay inside the terminal workspace' });
    return;
  }
  let timeoutMs = Number(payload.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) timeoutMs = DEFAULT_TIMEOUT_MS;
  if (timeoutMs > MAX_TIMEOUT_MS) {
    sendJson(res, 400, { error: 'timeoutMs exceeds the maximum allowed duration' });
    return;
  }

  busy = true;
  // Never log raw command text: it may contain secrets or sensitive paths.
  log(`run: [REDACTED] (${command.length} chars)`);
  const child = spawn('/system/bin/sh', ['-c', command], {
    cwd,
    env: {
      PATH: '/system/bin',
      HOME: workspaceDir,
      TMPDIR: dataDir,
    },
  });

  const stdoutChunks = [];
  const stderrChunks = [];
  let outputBytes = 0;
  let truncated = false;
  const collect = (store) => (chunk) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    if (outputBytes + buf.length > MAX_OUTPUT_BYTES) {
      truncated = true;
      const remaining = MAX_OUTPUT_BYTES - outputBytes;
      if (remaining > 0) store.push(buf.subarray(0, remaining));
      outputBytes = MAX_OUTPUT_BYTES;
      return;
    }
    outputBytes += buf.length;
    store.push(buf);
  };
  child.stdout.on('data', collect(stdoutChunks));
  child.stderr.on('data', collect(stderrChunks));

  // codeql[js/resource-exhaustion] timeoutMs is clamped to <= MAX_TIMEOUT_MS (120000) above before use; this loopback endpoint is owner-token authenticated and runs one child at a time (busy flag).
  let finished = false;
  let timer = null;
  const finish = () => {
    if (finished) return false;
    finished = true;
    if (timer) clearTimeout(timer);
    busy = false;
    return true;
  };
  timer = setTimeout(() => {
    try { child.kill('SIGKILL'); } catch { /* already exited */ }
  }, timeoutMs);

  child.on('error', (err) => {
    if (!finish() || res.writableEnded) return;
    log(`spawn failed: ${err.message}`);
    sendJson(res, 500, { error: 'failed to start shell', detail: err.message });
  });
  child.on('close', (code, signal) => {
    if (!finish() || res.writableEnded) return;
    log(`exit: ${code === null ? signal : code}`);
    sendJson(res, 200, {
      exitCode: code,
      signal: signal || null,
      timedOut: signal === 'SIGKILL',
      stdout: Buffer.concat(stdoutChunks).toString('utf8'),
      stderr: Buffer.concat(stderrChunks).toString('utf8'),
      truncated,
    });
  });
}

function shutdownServer(done) {
  if (!server) {
    if (done) done();
    return;
  }
  const closing = server;
  server = null;
  expectedToken = null;
  shuttingDown = true;
  // Stop accepting new connections and reject any request still sent on an
  // existing socket (expectedToken is cleared). An already-running job keeps
  // its connection until its final response is written, so the job poller can
  // still post the result instead of leaving the job stuck as `running`.
  closing.close(() => {
    log('terminal http server stopped');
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
      // Unauthenticated liveness only — never leak busy/command/port state.
      // Callers that need more must present the terminal token on /run.
      sendJson(res, 200, { ok: true });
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
