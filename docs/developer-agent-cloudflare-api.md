# Badboy Developer Agent — Cloudflare API foundation

This phase moves the existing read-only Analysis Copilot request behind a dedicated Cloudflare API contract. It does not yet connect to GitHub or execute repository operations.

## Endpoints

### `GET /api/developer/health`

Returns availability for the Developer Agent engine and capabilities.

- Developer mode has exactly one engine: the Badboy Native Engine, available when the Workers AI `AI` binding is configured in `wrangler.json`.
- There is no external provider, client-selected model, Copilot engine, Auto mode, or fallback for Developer mode. If the native binding is missing, analysis returns `503 BADBOY_NATIVE_ENGINE_NOT_CONFIGURED`.
- Repository read/write and workflow dispatch are explicitly reported as unavailable.

### `POST /api/developer/analyze`

Accepts JSON:

```json
{
  "prompt": "Plan a safe repository inspector",
  "projectContext": "Optional user-provided project summary",
  "requestedEngine": "native"
}
```

Limits:
- Request body: 16 KiB.
- Prompt: 1–4,000 characters.
- Project context: at most 8,000 characters.
- Engine: `native` is the only engine. Legacy `copilot`/`auto` values from older app versions are accepted for compatibility and transparently resolved to Badboy Native.

The response is Server-Sent Events (SSE). Events include a server-generated task correlation ID, selected engine, status, and streamed text chunks. The mobile Developer Mode displays the task ID and preserves the existing streamed analysis experience.

## D1 persistence foundation

The Worker config declares the `AGENT_DB` binding for the existing `badboy-agent-db` database. The checked-in migration `migrations/0001_agent_persistence.sql` creates additive tables for:

- Developer Agent tasks and append-only task events.
- Owner-scoped projects and project memory, including privacy classification and deletion timestamps.
- Minimal audit records for important actions.

The storage adapter in `functions/api/agentStorage.ts` uses prepared statements, owner-scoped reads/deletes, and owner-checked `INSERT … SELECT` for task events and project memory. Task event payloads and summaries have explicit size limits.

**Important security boundary:** the adapter's `ownerId` argument must be derived from a server-verified identity, such as a validated Cloudflare Access JWT. It must never be trusted from a request body, query parameter, or unverified header. The adapter is not yet wired to a public API route. D1 persistence endpoints must remain disabled until Cloudflare Access identity verification, allowed-email policy, and mobile sign-in/token handling are implemented and tested.

The migration is committed but is not applied to the remote database by this PR. Its task-event and project-memory foreign keys now include the owner key, and task-parent references are owner-constrained. The storage adapter also rejects a child task unless its parent belongs to the same verified owner. Use a local D1 migration test first; apply remotely only after explicit approval.

## Cloudflare Access configuration

Configure these Worker environment variables before any private route is enabled:

- `CF_ACCESS_TEAM_DOMAIN`: the Access team domain, for example `https://<team>.cloudflareaccess.com` (origin only; no path).
- `CF_ACCESS_AUD`: the exact audience tag for the protected Access application.
- `CF_ACCESS_ALLOWED_EMAILS`: comma-separated, normalized email allowlist for this personal instance.

The verifier fetches the public signing keys from Cloudflare Access' `/cdn-cgi/access/certs` endpoint at the configured team origin. It accepts RS256 only and never logs or returns token contents. Missing configuration fails closed with HTTP 503; missing/invalid/expired tokens fail with HTTP 401; identities outside the allowlist fail with HTTP 403.

## Safety boundaries

- Analysis only: no GitHub repository reads, file writes, branch creation, workflow dispatch, shell execution, or PR creation.
- All Developer mode model calls (analysis and agentic tool/research workflows) run on the Badboy Native Engine only; the existing plan, QA, Project Brain, plugin, research, and tool features remain intact and are invoked through the engine on demand. Write actions stay behind the existing owner-approval flows.
- Audit logs must not contain prompts, project context, provider bodies, or credentials.
- Existing Chat, Voice, Wake Word, Memory, transcription, TTS, provider fallback, and normal chat routing are unchanged (Developer mode is isolated from them).
- No public route currently reads or writes the new D1 tables.

## Hard rules (server-enforced)

Every Developer-mode request runs under `BADBOY_NATIVE_HARD_RULES` (`functions/api/nativeEngine.ts`), injected into the native prompts and mirrored by server-side enforcement:

1. **Owner permission first** — no write, send, create, delete, device, account, or other side-effect action without the owner's explicit permission through the existing single-use approval flow (`POST /api/integrations/approval`, 60-second tokens bound to the exact action). The engine may only propose/draft actions; it never executes them itself.
2. **Allowlist only** — the tool loop rejects any tool name not in `TOOL_DEFINITIONS` before dispatch. The engine never invents tools, endpoints, shell commands, or network calls at runtime.
3. **No secrets/shell/arbitrary network** — no credential retrieval, no shell/file access, no arbitrary URLs in Developer mode.
4. **Read-only until approved** — registered integration tools are read-only. The write endpoints (`POST /api/integrations/slack/send`, `POST /api/integrations/home-assistant/service`) exist only behind the approval flow above and are never called by the engine directly.
5. **Honest limits** — tool budgets and owner plugin toggles are respected; failures are reported plainly and never retried through another engine.

Currently registered read tools (11): `calculator`, `current_datetime`, `count_words`, `web_research`, `omni_search`, `home_assistant_states`, `slack_history`, `discord_history`, `google_calendar_events`, `integration_status`, `memory_search`.

## Adding a future Developer capability

Developer features stay intact and become usable by the Badboy Native Engine through one registry: `TOOL_DEFINITIONS` in `functions/api/agenticAssistant.ts`.

1. Add the tool definition to `TOOL_DEFINITIONS` (name, description, strict parameters).
2. Add its allowlisted handler: local deterministic tools go in `executeAgentTool`; read-only integration tools go in `INTEGRATION_TOOL_NAMES` + `executeReadOnlyIntegrationTool` dispatch. Add a `TOOL_PLUGIN_BY_NAME` entry when the tool is plugin-gated.
3. Done — `getNativeCapabilities()`/`buildNativeCapabilityPrompt()` are derived from the registry, so Developer mode exposes the new capability automatically. No provider, model, or fallback wiring is needed or allowed.
4. The native engine never invents tools at runtime; it may only call registered capabilities, within the existing tool-call budget. Write actions must keep the existing owner-approval flows.

## Next phase

Complete local D1 migration tests and mobile-compatible authentication handoff. Bind the owner key only from the verified `sub`. Add authenticated task-history and project-memory routes only after the auth boundary is proven end-to-end. GitHub integration must use a secure GitHub App or OAuth authorization flow, server-side credential handling, repository-scoped permissions, and read-only access by default. Approved writes and workflow dispatch must remain separately permission-gated. Do not send a PAT or GitHub App private key to the mobile app or to an AI prompt.
