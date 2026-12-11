import assert from "node:assert/strict";
import test from "node:test";
import {
  decryptGithubToken,
  encryptGithubToken,
  handleGithubOAuthRequest,
  isGithubOAuthConfigured,
  type GithubOAuthEnv,
} from "./githubOAuth.ts";

const TEST_KEY = Buffer.from(Uint8Array.from({ length: 32 }, (_, i) => i + 1)).toString("base64");
const OTHER_KEY = Buffer.from(Uint8Array.from({ length: 32 }, () => 9)).toString("base64");

function fakeDb() {
  const states = new Map<string, Record<string, unknown>>();
  const connections = new Map<string, Record<string, unknown>>();
  const db = {
    prepare(sql: string) {
      const statement = {
        args: [] as unknown[],
        bind(...args: unknown[]) {
          statement.args = args;
          return statement;
        },
        async run() {
          const a = statement.args;
          if (sql.includes("INSERT INTO github_oauth_states")) {
            states.set(String(a[0]), { state: a[0], owner_id: a[1], expires_at: a[2], created_at: a[3] });
          } else if (sql.includes("DELETE FROM github_oauth_states")) {
            states.delete(String(a[0]));
          } else if (sql.includes("INSERT INTO github_connections")) {
            connections.set(String(a[0]), {
              owner_id: a[0], github_login: a[1], encrypted_token: a[2], scopes: a[3], created_at: a[4], updated_at: a[5],
            });
          } else if (sql.includes("DELETE FROM github_connections")) {
            connections.delete(String(a[0]));
          }
          return { success: true, meta: { changes: 1 } };
        },
        async first() {
          const a = statement.args;
          if (sql.includes("FROM github_oauth_states")) return states.get(String(a[0])) ?? null;
          if (sql.includes("FROM github_connections")) return connections.get(String(a[0])) ?? null;
          return null;
        },
      };
      return statement;
    },
  };
  return { db: db as never, states, connections };
}

function oauthEnv(db: unknown): GithubOAuthEnv {
  return {
    AGENT_DB: db as GithubOAuthEnv["AGENT_DB"],
    GITHUB_OAUTH_CLIENT_ID: "client-123",
    GITHUB_OAUTH_CLIENT_SECRET: "secret-xyz",
    TOKEN_ENCRYPTION_KEY: TEST_KEY,
  };
}

test("github token encryption round-trips and fails closed with a wrong key", async () => {
  const stored = await encryptGithubToken(TEST_KEY, "gho_secret_token");
  assert.ok(!stored.includes("gho_secret_token"));
  assert.equal(await decryptGithubToken(TEST_KEY, stored), "gho_secret_token");
  assert.equal(await decryptGithubToken(OTHER_KEY, stored), null);
  assert.equal(await decryptGithubToken(TEST_KEY, "not-a-valid-value"), null);
});

test("oauth config reports disabled without leaking secrets when unconfigured", async () => {
  const { db } = fakeDb();
  const env: GithubOAuthEnv = { AGENT_DB: db as never };
  assert.equal(isGithubOAuthConfigured(env), false);
  const response = await handleGithubOAuthRequest(
    new Request("https://worker.example/api/github/oauth/config"),
    "/api/github/oauth/config",
    env,
    "owner-a",
  );
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.equal(JSON.parse(body).enabled, false);
  assert.ok(!body.includes("secret"));
});

test("oauth start requires owner and callback stores only the encrypted token", async () => {
  const { db, connections } = fakeDb();
  const env = oauthEnv(db);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://github.com/login/oauth/access_token")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      assert.equal(body.client_id, "client-123");
      assert.equal(body.client_secret, "secret-xyz");
      assert.equal(body.code, "code-123");
      return Response.json({ access_token: "gho_secret_token", scope: "repo" });
    }
    if (url === "https://api.github.com/user") {
      assert.match(String((init?.headers as Record<string, string>)?.Authorization ?? ""), /Bearer gho_secret_token/);
      return Response.json({ login: "octocat" });
    }
    throw new Error(`Unexpected fetch ${url}`);
  }) as typeof globalThis.fetch;

  try {
    const unauthenticated = await handleGithubOAuthRequest(
      new Request("https://worker.example/api/github/oauth/start"),
      "/api/github/oauth/start",
      env,
      "",
    );
    assert.equal(unauthenticated.status, 401);

    const start = await handleGithubOAuthRequest(
      new Request("https://worker.example/api/github/oauth/start"),
      "/api/github/oauth/start",
      env,
      "owner-a",
    );
    assert.equal(start.status, 200);
    const { authorizeUrl } = await start.json() as { authorizeUrl: string };
    const state = new URL(authorizeUrl).searchParams.get("state");
    assert.ok(state, "authorize URL carries a state nonce");
    assert.match(authorizeUrl, /scope=repo/);

    const callback = await handleGithubOAuthRequest(
      new Request(`https://worker.example/api/github/oauth/callback?code=code-123&state=${state}`),
      "/api/github/oauth/callback",
      env,
      "",
    );
    assert.equal(callback.status, 302);
    assert.match(callback.headers.get("location") ?? "", /github=connected/);

    const stored = connections.get("owner-a");
    assert.ok(stored, "connection row stored");
    assert.equal(stored.github_login, "octocat");
    assert.ok(!String(stored.encrypted_token).includes("gho_secret_token"), "token is stored encrypted");
    assert.equal(await decryptGithubToken(TEST_KEY, String(stored.encrypted_token)), "gho_secret_token");

    const status = await handleGithubOAuthRequest(
      new Request("https://worker.example/api/github/oauth/status"),
      "/api/github/oauth/status",
      env,
      "owner-a",
    );
    const statusBody = await status.text();
    assert.match(statusBody, /"connected":true/);
    assert.match(statusBody, /octocat/);
    assert.ok(!statusBody.includes("gho_secret_token"), "status never returns the token");

    // State is single-use: replaying the callback must not connect again.
    const replay = await handleGithubOAuthRequest(
      new Request(`https://worker.example/api/github/oauth/callback?code=code-123&state=${state}`),
      "/api/github/oauth/callback",
      env,
      "",
    );
    assert.match(replay.headers.get("location") ?? "", /github=failed/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("oauth disconnect deletes the stored connection", async () => {
  const { db, connections } = fakeDb();
  const env = oauthEnv(db);
  const encrypted = await encryptGithubToken(TEST_KEY, "gho_secret_token");
  connections.set("owner-a", {
    owner_id: "owner-a", github_login: "octocat", encrypted_token: encrypted, scopes: "repo",
    created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z",
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(null, { status: 200 })) as typeof globalThis.fetch;
  try {
    const response = await handleGithubOAuthRequest(
      new Request("https://worker.example/api/github/oauth/disconnect", { method: "POST" }),
      "/api/github/oauth/disconnect",
      env,
      "owner-a",
    );
    assert.equal(response.status, 200);
    assert.equal(connections.has("owner-a"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("oauth start reports not configured and callback rejects expired or failed exchanges", async () => {
  const { db, states } = fakeDb();
  const unconfigured: GithubOAuthEnv = { AGENT_DB: db as never };
  const start = await handleGithubOAuthRequest(
    new Request("https://worker.example/api/github/oauth/start"),
    "/api/github/oauth/start",
    unconfigured,
    "owner-a",
  );
  assert.equal(start.status, 503);
  assert.match(await start.text(), /OAUTH_NOT_CONFIGURED/);

  const env = oauthEnv(db);
  states.set("stale-state", {
    state: "stale-state", owner_id: "owner-a",
    expires_at: new Date(Date.now() - 1000).toISOString(),
    created_at: new Date().toISOString(),
  });
  const expired = await handleGithubOAuthRequest(
    new Request("https://worker.example/api/github/oauth/callback?code=x&state=stale-state"),
    "/api/github/oauth/callback",
    env,
    "",
  );
  assert.match(expired.headers.get("location") ?? "", /github=failed/);
  assert.equal(states.has("stale-state"), false, "expired state is consumed/deleted");

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ error: "bad_verification_code" }, { status: 401 })) as typeof globalThis.fetch;
  try {
    const start2 = await handleGithubOAuthRequest(
      new Request("https://worker.example/api/github/oauth/start"),
      "/api/github/oauth/start",
      env,
      "owner-a",
    );
    const { authorizeUrl } = await start2.json() as { authorizeUrl: string };
    const state = new URL(authorizeUrl).searchParams.get("state");
    assert.ok(state);
    const failed = await handleGithubOAuthRequest(
      new Request(`https://worker.example/api/github/oauth/callback?code=bad&state=${state}`),
      "/api/github/oauth/callback",
      env,
      "",
    );
    assert.match(failed.headers.get("location") ?? "", /github=failed/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("resolveGithubToken prefers the stored OAuth token, then the forwarded PAT", async () => {
  const { db, connections } = fakeDb();
  const env = oauthEnv(db);
  const { resolveGithubToken } = await import("./githubOAuth.ts");
  assert.equal(await resolveGithubToken(env, "owner-a", "ghp_forwarded"), "ghp_forwarded");
  connections.set("owner-a", {
    owner_id: "owner-a", github_login: "octocat",
    encrypted_token: await encryptGithubToken(TEST_KEY, "gho_stored_oauth"),
    scopes: "repo", created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(await resolveGithubToken(env, "owner-a", "ghp_forwarded"), "gho_stored_oauth");
  assert.equal(await resolveGithubToken(env, "owner-b", null), null);
  assert.equal(await resolveGithubToken({} as GithubOAuthEnv, "owner-a", "ghp_forwarded"), "ghp_forwarded");
});
