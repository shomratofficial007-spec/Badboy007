import type { D1Database } from './agentStorage.ts';

/**
 * Optional "Connect with GitHub" (OAuth App) for the owner.
 *
 * This is an alternative to the existing phone SecureStore PAT flow, which
 * stays untouched: the OAuth access token is stored AES-GCM encrypted in D1
 * (key from the TOKEN_ENCRYPTION_KEY Worker secret) and only ever decrypted
 * in memory for a single GitHub API call. It is never returned to clients
 * and never logged. If OAuth is not configured (env vars absent), every
 * endpoint reports it as disabled and the PAT flow remains the way to
 * connect GitHub.
 */
export interface GithubOAuthEnv {
  AGENT_DB?: D1Database;
  GITHUB_OAUTH_CLIENT_ID?: string;
  GITHUB_OAUTH_CLIENT_SECRET?: string;
  TOKEN_ENCRYPTION_KEY?: string;
}

type Db = Pick<D1Database, 'prepare'>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
    },
  });
}

export function isGithubOAuthConfigured(env: GithubOAuthEnv): boolean {
  return Boolean(
    env.AGENT_DB
    && env.GITHUB_OAUTH_CLIENT_ID?.trim()
    && env.GITHUB_OAUTH_CLIENT_SECRET?.trim()
    && env.TOKEN_ENCRYPTION_KEY?.trim(),
  );
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replace(/\s+/g, ''));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

async function importEncryptionKey(keyBase64: string): Promise<CryptoKey> {
  const raw = base64ToBytes(keyBase64.trim());
  if (raw.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must decode to 32 bytes.');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** Encrypt a GitHub access token for D1 storage. Format: v1.<iv>.<ciphertext>, both base64. */
export async function encryptGithubToken(keyBase64: string, plaintext: string): Promise<string> {
  const key = await importEncryptionKey(keyBase64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext)));
  return `v1.${bytesToBase64(iv)}.${bytesToBase64(cipher)}`;
}

export async function decryptGithubToken(keyBase64: string, stored: string): Promise<string | null> {
  try {
    const [version, ivPart, cipherPart] = stored.split('.');
    if (version !== 'v1' || !ivPart || !cipherPart) return null;
    const key = await importEncryptionKey(keyBase64);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(ivPart) },
      key,
      base64ToBytes(cipherPart),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/**
 * Resolve the GitHub token for one tool call: stored OAuth token first
 * (decrypted in memory only), then the per-request forwarded PAT, else null
 * (callers may still attempt tokenless reads of public repositories).
 */
export async function resolveGithubToken(
  env: GithubOAuthEnv,
  ownerId: string,
  forwardedToken: string | null,
): Promise<string | null> {
  const forwarded = forwardedToken?.trim() ? forwardedToken.trim() : null;
  if (!env.AGENT_DB || !env.TOKEN_ENCRYPTION_KEY?.trim() || !ownerId) return forwarded;
  try {
    const row = await env.AGENT_DB.prepare(
      'SELECT encrypted_token FROM github_connections WHERE owner_id = ? LIMIT 1',
    ).bind(ownerId).first<{ encrypted_token: string }>();
    if (row?.encrypted_token) {
      const decrypted = await decryptGithubToken(env.TOKEN_ENCRYPTION_KEY, row.encrypted_token);
      if (decrypted) return decrypted;
    }
  } catch {
    // Fall through to the forwarded PAT below.
  }
  return forwarded;
}

function oauthCallbackUrl(request: Request): string {
  const url = new URL(request.url);
  return `${url.origin}/api/github/oauth/callback`;
}

function appRedirect(result: 'connected' | 'failed'): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: `badboyai://settings?github=${result}` },
  });
}

export async function handleGithubOAuthRequest(
  request: Request,
  pathname: string,
  env: GithubOAuthEnv,
  ownerId: string,
): Promise<Response> {
  const db = env.AGENT_DB as Db | undefined;

  if (request.method === 'GET' && pathname === '/api/github/oauth/config') {
    if (!ownerId) return json({ error: 'Owner authentication required.' }, 401);
    return json({
      enabled: isGithubOAuthConfigured(env),
      clientId: env.GITHUB_OAUTH_CLIENT_ID?.trim() || null,
    });
  }

  if (request.method === 'GET' && pathname === '/api/github/oauth/start') {
    if (!ownerId) return json({ error: 'Owner authentication required.' }, 401);
    if (!isGithubOAuthConfigured(env) || !db) {
      return json({ code: 'OAUTH_NOT_CONFIGURED', error: 'GitHub OAuth is not configured on this server. Use PAT in Settings instead.' }, 503);
    }
    const state = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
    await db.prepare(
      'INSERT INTO github_oauth_states (state, owner_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    ).bind(state, ownerId, expiresAt, now.toISOString()).run();
    const authorize = new URL('https://github.com/login/oauth/authorize');
    authorize.searchParams.set('client_id', env.GITHUB_OAUTH_CLIENT_ID!.trim());
    authorize.searchParams.set('redirect_uri', oauthCallbackUrl(request));
    authorize.searchParams.set('scope', 'repo');
    authorize.searchParams.set('state', state);
    authorize.searchParams.set('allow_signup', 'false');
    return json({ authorizeUrl: authorize.toString() });
  }

  if (request.method === 'GET' && pathname === '/api/github/oauth/callback') {
    const url = new URL(request.url);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (!code || !state || !isGithubOAuthConfigured(env) || !db) return appRedirect('failed');
    let callbackOwnerId = '';
    try {
      const row = await db.prepare(
        'SELECT owner_id, expires_at FROM github_oauth_states WHERE state = ? LIMIT 1',
      ).bind(state).first<{ owner_id: string; expires_at: string }>();
      await db.prepare('DELETE FROM github_oauth_states WHERE state = ?').bind(state).run();
      if (!row || new Date(row.expires_at).getTime() < Date.now()) return appRedirect('failed');
      callbackOwnerId = row.owner_id;
    } catch {
      return appRedirect('failed');
    }

    let accessToken = '';
    let scopes = '';
    try {
      const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: env.GITHUB_OAUTH_CLIENT_ID!.trim(),
          client_secret: env.GITHUB_OAUTH_CLIENT_SECRET!.trim(),
          code,
          redirect_uri: oauthCallbackUrl(request),
        }),
      });
      const payload = await tokenResponse.json().catch(() => ({})) as {
        access_token?: string;
        scope?: string;
        error?: string;
      };
      if (!tokenResponse.ok || !payload.access_token) return appRedirect('failed');
      accessToken = payload.access_token;
      scopes = typeof payload.scope === 'string' ? payload.scope : '';
    } catch {
      return appRedirect('failed');
    }

    try {
      const userResponse = await fetch('https://api.github.com/user', {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${accessToken}`,
          'User-Agent': 'BadboyAI-GitHubConnect',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
      if (!userResponse.ok) return appRedirect('failed');
      const user = await userResponse.json().catch(() => ({})) as { login?: string };
      if (!user.login) return appRedirect('failed');
      const encrypted = await encryptGithubToken(env.TOKEN_ENCRYPTION_KEY!, accessToken);
      const now = new Date().toISOString();
      await db.prepare(
        `INSERT INTO github_connections (owner_id, github_login, encrypted_token, scopes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_id) DO UPDATE SET
           github_login = excluded.github_login,
           encrypted_token = excluded.encrypted_token,
           scopes = excluded.scopes,
           updated_at = excluded.updated_at`,
      ).bind(callbackOwnerId, user.login, encrypted, scopes, now, now).run();
    } catch {
      return appRedirect('failed');
    }
    return appRedirect('connected');
  }

  if (request.method === 'GET' && pathname === '/api/github/oauth/status') {
    if (!ownerId) return json({ error: 'Owner authentication required.' }, 401);
    const enabled = isGithubOAuthConfigured(env);
    if (!enabled || !db) return json({ enabled: false, connected: false });
    const row = await db.prepare(
      'SELECT github_login, scopes, updated_at FROM github_connections WHERE owner_id = ? LIMIT 1',
    ).bind(ownerId).first<{ github_login: string; scopes: string | null; updated_at: string }>();
    if (!row) return json({ enabled: true, connected: false });
    return json({
      enabled: true,
      connected: true,
      login: row.github_login,
      scopes: row.scopes ?? '',
      updatedAt: row.updated_at,
    });
  }

  if (request.method === 'POST' && pathname === '/api/github/oauth/disconnect') {
    if (!ownerId) return json({ error: 'Owner authentication required.' }, 401);
    if (!db) return json({ connected: false });
    const row = await db.prepare(
      'SELECT encrypted_token FROM github_connections WHERE owner_id = ? LIMIT 1',
    ).bind(ownerId).first<{ encrypted_token: string }>();
    // Best-effort revocation at GitHub; local deletion happens regardless.
    if (row?.encrypted_token && env.GITHUB_OAUTH_CLIENT_ID && env.GITHUB_OAUTH_CLIENT_SECRET && env.TOKEN_ENCRYPTION_KEY) {
      const token = await decryptGithubToken(env.TOKEN_ENCRYPTION_KEY, row.encrypted_token);
      if (token) {
        try {
          const basic = btoa(`${env.GITHUB_OAUTH_CLIENT_ID.trim()}:${env.GITHUB_OAUTH_CLIENT_SECRET.trim()}`);
          await fetch(`https://api.github.com/applications/${encodeURIComponent(env.GITHUB_OAUTH_CLIENT_ID.trim())}/token`, {
            method: 'DELETE',
            headers: {
              Accept: 'application/vnd.github+json',
              Authorization: `Basic ${basic}`,
              'User-Agent': 'BadboyAI-GitHubConnect',
              'X-GitHub-Api-Version': '2022-11-28',
            },
            body: JSON.stringify({ access_token: token }),
          });
        } catch {
          // Ignore revocation failures; the local row is deleted below.
        }
      }
    }
    await db.prepare('DELETE FROM github_connections WHERE owner_id = ?').bind(ownerId).run();
    return json({ connected: false });
  }

  return json({ error: 'Endpoint not found.' }, 404);
}
