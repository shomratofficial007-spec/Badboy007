# Badboy AI — Feature Knowledge Base (for AI agents and developers)

> **MANDATORY: read this file before starting any feature work.**
> It is the single inventory of what already exists in this repository, so no
> agent re-discovers (or re-builds, or breaks) a feature that is already there.
>
> **Auto-update rule (Owner mandate, 2026-12-14):** every PR that adds,
> changes, or removes a feature MUST update the matching section of this file
> **in the same PR**, and add a row to the Update Log at the bottom. The PR
> template carries a checkbox for this. A feature that is not written here
> does not officially exist — the next agent will not know about it.

Last verified against `main` on 2026-12-14.

---

## 0. Architecture in one paragraph

Expo mobile app (`artifacts/mobile`) + one Cloudflare Worker
(`functions/api/[[path]].ts`, D1 binding `AGENT_DB`, wrangler.json) is the
only backend. On-device providers are proxied through the Worker with the
user's own key (`X-Provider-Key`); with no saved key, requests use the
worker's Server AI env keys. Native Android features live in local Expo
modules under `artifacts/mobile/modules/` (`badboy-wakeword`,
`badboy-device`). Rulebook: `CONTRIBUTING.md` (mirrors `AGENTS.md`,
`CLAUDE.md`, `replit.md`) — protected files, draft PR + explicit Owner
permission only. Owner merges by hand; agents open draft PRs only.

## 1. Chat

- **Mobile chain** — `artifacts/mobile/lib/assistant/api.ts`:
  `CHAT_PROVIDER_CHAIN` (exported): Groq `qwen/qwen3.8-27b` joins at
  0s/1s/2s, Gemini `gemini-2.5-flash` at 3s, final Groq retry at 5s; every
  stop has a 5s first-token deadline measured from its own start. Stops race
  in parallel (`raceStaggeredProviders`); first token wins, others abort.
  No retired provider is a chain stop. Settings-selected single provider is
  bypassed in chain mode by design.
- **Agentic chat** uses the same chain inside `streamAgenticReply`
  (worker route with `providerId` + validated attachments; no saved key →
  Server AI worker route).
- **All-stops-failed message (Owner wording, do not change casually):**
  `Badboy ব্যর্থ হয়েছে। আবার চেষ্টা করুন।` — never append upstream error
  text or provider names.
- **Server AI / Worker** — `functions/api/[[path]].ts`
  `fetchChatWithProviderFallbacks`: **Groq only** (Owner decision
  2026-12-14 — the three Groq server keys rotate, see below),
  switching keys only before any response bytes reach the client.
  `functions/api/agenticAssistant.ts` `buildFinalAnswerCandidates`:
  Groq → Gemini → OpenRouter-free for ordinary agentic turns;
  tool/multi-agent modes use the configured tool-capable Groq chat model
  (OpenRouter remains only as a legacy fallback when no Groq key is set;
  Gemini-only deployments still reject those modes with 503). The mobile app's own
  provider selection/proxy routing is unchanged by this.
  Groq `qwen/qwen3.8-27b` → Gemini for ordinary agentic turns;
  server-managed tool/multi-agent planner, executor and reviewer stages use
  the Groq completions endpoint with the server Groq key and
  `max_completion_tokens`, and those modes require a configured Groq key.
  Personal provider and Badboy Native paths are unchanged. The mobile app's
  own provider selection/proxy routing is unchanged by this.
- **Groq key pool (3 keys)** — `functions/api/groqProvider.ts`:
  `groqApiKeys()`, `hasGroqApiKey()`, `rotatedGroqApiKeys()`,
  `nextGroqApiKey()`. Env: `GROQ_API_KEY`, `GROQ_API_KEY_2`,
  `GROQ_API_KEY_3` (Cloudflare variables). Chat fallback and transcription
  try keys in rotated order; agentic picks round-robin per turn. Single-key
  deployments behave exactly as before (de-duplicated).
- **Developer mode** — Worker side is Badboy Native Engine **only**
  (`fetchDeveloperAnalysisNative`, no provider fallback). Mobile:
  `settings.developerEngine` (`native` default). Copilot SDK engine
  selection is isolated to Developer tasks and must never change normal
  Chat/Voice routing.
- **Provider presets / user keys** — `providerSettingsCore.ts`; keys stored
  in SecureStore, sent as `X-Provider-Key` to the worker proxy
  (`providerProxy.ts`), never stored server-side.
- **Opt-in Capabilities plugin** — `artifacts/mobile/lib/assistant/pluginCatalog.ts`
  keeps it off by default. When enabled, capability-specific chat requests use
  the tool loop; `capability_list` exposes only owner-scoped metadata and
  selectable OpenAPI operation IDs in 4,000-character pages (`offset` /
  `nextOffset`) with external metadata wrapped as untrusted data.
  `capability_run` can execute one selected declarative GET/HEAD operation
  only (Worker tool loop and the authenticated read-only `/api/capabilities/chat/*`
  bridge used by Local OmniRoute; local chat is never silently sent to the cloud). Chat never auto-runs connected MCP tools
  because a server-controlled tool name cannot prove read-only behavior; use
  the Capabilities screen for MCP calls and Owner & user approval. The screen
  displays run output as text and requires selecting one OpenAPI operation
  before running it. HTTP and MCP tool-level failures are reported as failures.
  If no executable MCP/OpenAPI adapter can be created, the Worker refuses
  instead of saving a placeholder "equivalent" synthesized skill.

## 2. Voice input

Two capture paths in `artifacts/mobile/app/(tabs)/index.tsx`
(`startVoiceCapture`, `finishRecordedVoice`):

1. **Native Android dictation** (expo-speech-recognition) when available for
   the language — partial transcripts, platform VAD endpointing.
2. **Recorded audio** (`expo-audio` recorder → `transcribeRecordedAudio` →
   Worker `POST /api/assistant/transcribe`): Groq Whisper primary, Gemini
   first for Bengali (`bn`) when configured (`[[path]].ts`
   `handleTranscriptionRequest`), each Groq key tried in rotation.

- Recorded-audio transcription shares a **45s total Worker budget**
  (`TRANSCRIPTION_TOTAL_BUDGET_MS`, 30s per provider attempt) measured from
  request entry, so upload/validation time counts against the same deadline.
  It returns HTTP 504 `TRANSCRIPTION_TIMEOUT` when a provider attempt times
  out or the total budget is exhausted, and 499 `TRANSCRIPTION_CANCELLED` for
  client abort; the mobile client aborts at 60s
  (`TRANSCRIPTION_TIMEOUT_MS` in `api.ts`).
- On transcription failure the cache recording is retained for 5 minutes
  (`VOICE_RETRY_TTL_MS` in `index.tsx`) and an in-app retry button
  (`voice-retry`) re-transcribes the same file into the composer draft without
  reopening the microphone (no auto-submit). A new capture, retry success, TTL
  expiry, or unmount deletes the retained file. Retry is blocked and the file
  is discarded when `voiceProcessingConsent` or `voiceInputEnabled` is turned
  off; its error/control state stays separate from the general chat error
  banner.
- Consent gates: `voiceProcessingConsent` (audio may leave device),
  `voiceInputEnabled`. Manual mic dictation stays an editable draft;
  wake/live turns auto-submit per `shouldAutoSubmitVoiceTranscript`
  (`voiceConversation.ts`).
- **Known issue (planned fix PR-1, 2026-12-14 plan):** wake handoff latency
  (service stop → permission → recorder start) clips the first words;
  recognizer silence endpointing clips the last words.

## 3. Voice output (TTS)

- `speak()` (expo-speech) in `lib/assistant/voice.ts` falls back to device TTS
  when cloud TTS fails/times out. `requestSpeech` owns the single 22s timeout
  (`SPEECH_REQUEST_TIMEOUT_MS` in `api.ts`); there is no second competing
  watchdog in `voice.ts`. Edge-TTS streaming endpoint also exists server-side
  (`synthesizeEdgeTts` in `[[path]].ts`, voice map `EDGE_TTS_VOICE_MAP`);
  SSML `xml:lang` is derived from the selected voice prefix (for example
  `bn-BD-NabanitaNeural` → `bn-BD`). It uses Microsoft's **public**
  TrustedClientToken client id, not a secret (allowlisted in `.gitleaks.toml`
  by exact line).
- Both speak paths in `index.tsx` (`speakVoiceReply`, `speakReplyMessage`)
  switch the audio session to playback before speaking, and pass `onStopped`
  so stopping/replacing speech settles callers once instead of leaving the
  voice turn or UI stuck. Each playback claims an ownership token only after
  the previous utterance is settled, and callbacks clear the active speaking
  state only when they still own it, so switching between answers keeps the
  second answer's stop control working. `SpeechLifecycleCallbacks.onStopped`
  is part of the `speak()` contract; `voiceSelfTest` and `developer-chat`
  also handle it.
- Gates: `voiceOutputEnabled`, `autoSpeakReplies` (default **off** for
  fresh installs), `voiceIdentifier(s)ByLanguage`, `voiceLanguage`
  (default `bn-BD`). Per-message "শুনুন" button always available.
- The model is told it can speak through `docs/AI-SUMMARY.md`, which is
  injected into both system prompts via `FEATURE_KNOWLEDGE_SUMMARY` (§11).

## 4. Wake word ("Hey Badboy") — native module `badboy-wakeword`

- `BadboyWakeWordService`: microphone **foreground service**,
  `START_STICKY`, TFLite model `assets/wake.tflite` (offline detection),
  threshold pref (default 0.696), boot receiver
  (`WakeWordBootReceiver`) best-effort restores from saved prefs after reboot
  or app update. Combined wake+terminal state in `CombinedServiceState.kt`;
  notification shows standby status. Minimum **Android 8 / API 26**
  (`Build.VERSION.SDK_INT >= 26`); below that the UI shows
  "requires Android 8 (API 26) or newer" — by design, not a bug.
- Android compatibility: the app installs on Android 7.0+ (API 24); native
  service, foreground-service type and notification handling are version-gated.
  Some Android releases restrict background foreground-service starts
  (including from `BOOT_COMPLETED`), so reboot/background auto-restore is
  best-effort and documented in `docs/VOICE_AUDIT_ANDROID_VALIDATION.md` and
  the Settings wake-word card; opening the app in the foreground resumes the
  listener on all supported versions.
- JS side: `lib/assistant/wakeWord.ts` (status/start/stop/subscribe),
  `wakeWordLifecycle.ts` (serialized start/stop FIFO queue),
  `wakeWordRetry.ts`. Detection emits `onWakeWordDetected`
  (`phrase: 'hey-badboy'`) → app sets voice session `wake`, restores the
  floating bubble (§5), stops the listener, starts voice capture.
- **Known issue A (PR-1):** the JS effect cleanup stops the service on
  component unmount, so swiping the app away kills wake listening even
  though the service itself is sticky. Service lifetime must follow the
  `wakeWordEnabled` setting only, plus `onTaskRemoved` restart.
- **Permissions required:** RECORD_AUDIO, POST_NOTIFICATIONS (API 33+),
  FOREGROUND_SERVICE_MICROPHONE. OEM battery killers remain the main
  real-world failure mode — battery-whitelist deep link is in the PR-2 plan.
- Settings: `wakeWordEnabled` (default on), `autoSubmitVoice` (default on).
  Consent + mic permission gates apply before start.

### Internal terminal engine (Developer Chat, loopback-only)

- `badboy-terminal.js` (embedded Node.js project, assets under
  `artifacts/mobile/nodejs-assets/nodejs-project/`) serves
  `http://127.0.0.1:3000/run` and `/health`, authenticated with the
  app-private `x-badboy-terminal-token` from `badboy_terminal` prefs.
- **Command policy is enforced server-side twice:** Worker
  `functions/api/terminalCommandPolicy.ts` rejects disallowed AI
  `terminal_run` / `POST /api/terminal/jobs` commands before queueing, and
  the mirrored `terminal-policy.js` blocks them again in Node before spawn.
  Only single allowlisted read/test/dev commands (`ls`, `cat`, `grep`,
  read-only `git`, `npm test`/`run`, `node --version`, …) are accepted — no
  shell chaining, redirection, expansion, eval flags, installs, network
  tools, writes/deletes, or paths outside the terminal workspace.
- **No raw command/payload logging:** Node logs `run: [REDACTED]` and only
  message type/length; `terminalJobPoller.ts` logs a redacted job line;
  `terminalLog.ts` redacts tokens/keys. `redirectOutputToLogcat: false`
  keeps embedded Node stdout/stderr out of logcat while the rn-bridge
  `terminal-log` channel still feeds the pinned live strip ("Small TV") in
  `developer-chat.tsx`.
- **Android security policy plugin**
  (`plugins/with-android-security-policy.js`): release builds disable global
  cleartext and use a `network_security_config` permitting HTTP only to
  `localhost`/`127.0.0.1` (needed for the loopback terminal server on
  Android 9+); debug/debugOptimized variants keep Expo's debug cleartext
  override for Metro. Backup rules exclude `badboy_terminal.xml` from cloud
  backup and device transfer (extending expo-secure-store's rules), and a
  keep rule preserves the nodejs-mobile bridge for reflection.
- **Notification Exit shutdown uses app-local IPC**, not HTTP:
  `TerminalServerControl` sends the rn-bridge `terminal-control` stop
  envelope through `RNNodeJsMobileModule.sendMessageToNodeChannel`; no
  token leaves SharedPreferences and no socket is opened for shutdown.

## 5. Floating assistant / Jarvis bubble — module `badboy-device`

- `FloatingAssistantService`: `TYPE_APPLICATION_OVERLAY` bubble (needs
  `SYSTEM_ALERT_WINDOW`, in `app.json`), live status text
  (`setFloatingAssistantStatus`), ■ stop-voice button, × hide button,
  logo animation. Notification deep-links to `badboyai://jarvis`.
- JS API: `lib/assistant/jarvis.ts` (`startFloatingAssistant`,
  `showFloatingAssistant`, `ensureFloatingAssistant`,
  `hideFloatingAssistant`, `setFloatingAssistantStatus`,
  `subscribeToFloatingAssistantStop`, screen-awareness reads).
- Wake detection restores the bubble (Owner requirement: Gemini-style,
  talk without opening the app). Bubble status texts: শুনছি… / ভাবছি… /
  বলছি… — driven by `floatingVoiceStatus` in `index.tsx`.
- Setting: `floatingAssistantEnabled` (default **off**) controls the
  always-running service; wake-triggered restore is unconditional but
  fails closed without the overlay permission.
- Screen awareness (`readVisibleScreenText`) is Android-only and
  permission-gated; never read screen content without consent.
- **Deep-link provenance contract & breaking change (`screen_context_type`):**
  `badboyai://jarvis` / Chat deep links carrying `screen_context` MUST declare
  `screen_context_type=multi` (Settings monitoring send → `tail` keep) or
  `screen_context_type=single` (Android `FloatingAssistantService` snapshot →
  `head` keep). `jarvis.tsx` forwards valid values and strips invalid ones;
  `app/(tabs)/index.tsx` drops the context with a warning log and clears the
  route when provenance is absent or invalid (fail-loud, no silent default).
  **Ops/support note (breaking change):** pre-existing saved bookmarks,
  notifications, or shared URLs using the retired `screen_context_keep` query
  param (or no `screen_context_type`) are rejected and dropped rather than
  migrated — no migration shim is kept.

## 6. Memory, attachments, data (Worker + D1)

- D1 `AGENT_DB`, database `badboy-agent-db`, **5 sequential migrations**
  in `migrations/` (0001 agent persistence … 0005 github connections).
  Tables include agent projects/tasks/memory/audit, attachments,
  terminal jobs, GitHub connections/OAuth states, integration approvals.
- Owner data isolation is enforced by owner-token auth
  (`personalAuth.ts`, `accessAuth.ts` — Cloudflare Access JWT + bearer).
  Mobile owner/session credentials live in SecureStore only.
- Attachments: validated references only, stored per-owner
  (`attachments.ts`); agentic turns load owner-scoped parts.

## 7. Integrations & jobs (env-configured, off unless keys set)

Worker `Env` supports (see `[[path]].ts` Env interface for the full list):
GitHub OAuth (`GITHUB_OAUTH_CLIENT_ID/SECRET`), Slack bot, Home Assistant,
Tavily/Serper/Netlas/Breach Directory search keys, integration approvals
hub (`integrationHub.ts`), terminal jobs (`terminalJobs.ts`) with live
status events. Developer data/agent storage routes live in
`developerData.ts` / `agentStorage.ts`. Treat all of these as
security-sensitive: least privilege, owner-scoped, fail closed.

## 8. Settings map (mobile, `lib/assistant/types.ts`)

Fresh installs default to **Server AI** (`aiProvider: 'server'`,
model `qwen/qwen3.8-27b`). Key voice/wake defaults:
`voiceProcessingConsent: false`, `voiceInputEnabled: true`,
`voiceOutputEnabled: true`, `autoSpeakReplies: false`,
`wakeWordEnabled: true`, `floatingAssistantEnabled: false`,
`autoSubmitVoice: true`, `voiceLanguage: 'bn-BD'`,
`developerEngine: 'native'`. Retired provider ids in saved settings are
migrated on load (`types.ts`) — that migration is intentional, keep it.

## 9. CI (GitHub Actions)

- `required-checks.yml` (added 2026-12-13, replacing the deleted
  `required-validation.yml`): **Secret Scan** (pinned gitleaks binary,
  `.gitleaks.toml`), **Dependency Review** (`pnpm audit`, GHSA allowlist
  synced with `SECURITY-EXCEPTIONS.md`), **License Compliance**,
  **API Security Tests**, **Authentication Tests**,
  **D1 Migration Validation** (local `--local` only, never production),
  plus **Feature Knowledge Sync** (regenerates the AI summary prompt
  file and fails on drift — see §11).
- Full plan + matrix: `docs/CI-CHECK-PLAN.md`. Draft PRs run fast checks;
  ready-for-review adds CodeQL, SonarCloud, ZAP, both APK builds.
- **Plugin-resolution flake (fixed on main via #215/#217):** release and
  CodeQL builds seed `kotlin-gradle-plugin` (every variant jar in its
  `.module`) into a local Maven repo via
  `.github/scripts/seed-kotlin-plugin.sh`, put it first in
  pluginManagement, cache only `files-2.1` artifacts (never metadata
  descriptors), and purge all descriptors on retry. ktfmt is removed
  from the CI-only RN included build in both workflows.
- Branch protection required-checks were **not** enabled as of 2026-12-13
  (Owner decision pending, after checks exist) — see CI plan §4.1.

## 10. Known pitfalls (do not rediscover these)

- **Android/arm64 host cannot run** `pnpm run test:vitest` or tsx-based
  mobile tests: `pnpm-workspace.yaml` overrides exclude android-arm64
  binaries (`rollup`, `esbuild`, `lightningcss`, `@tailwindcss/oxide`).
  Local workaround (gitignored `node_modules` only, no repo change):
  place the `@esbuild/android-arm64` package next to esbuild — see PR
  history. `wrangler`/`workerd` also unsupported on android/arm64: verify
  D1 migrations with `node:sqlite` locally, wrangler only in CI.
- **`functions/tsconfig.json`** is `composite` without `outDir` →
  `tsc --build` emits `.js`/`.d.ts` under `functions/`; clean with
  `git clean -fdq functions/` **only when you have no real edits there**,
  and never combine with `git checkout -- functions/` after editing.
- **pnpm version trap:** repo pins `pnpm@10.8.1` everywhere.
  `minimumReleaseAge: 1440` needs pnpm ≥10.16 (currently inert).
  Running a newer host pnpm rewrites `pnpm-lock.yaml` and drops
  `package.json#pnpm` overrides/patches — always restore the lockfile
  (`git checkout -- pnpm-lock.yaml`) before committing.
- **Duplicate-constant trap:** Kotlin top-level consts in a module must be
  declared once (the wakeword APK breakage, #214).
- **React Native `window` is `global`:** native `window` has no DOM
  `addEventListener` and there is no `document`. Page-lifecycle listeners must
  capability-check targets (`hasEventListenerPair` in
  `lib/assistant/chatPersistLifecycle.ts`), never assume `typeof window`.
- **`ErrorFallback` must stay provider-independent:** `ErrorBoundary` wraps
  the providers, so the fallback cannot call `useColors`/`useAssistant`; it
  uses the static `colors.themes.badboy` palette so a startup error is shown
  instead of throwing a second provider error that masks it.
- No OpenAI/GPT provider or model anywhere — runtime, presets, CI, docs.
  (`/openai/v1` compatible-API paths for Groq/Gemini are a different
  provider and allowed; never route to a GPT-hosted model.)

## 11. AI auto-knowledge — Badboy's own brain (Owner mandate, 2026-12-14)

Badboy's model must always know its own current features — and learn new
ones automatically — without anyone hand-writing prompt text per feature:

- **Source of truth:** `docs/AI-SUMMARY.md` — the condensed feature list
  written for the model (identity, "you CAN speak", chat/voice/wakeword/
  bubble/memory/developer/integrations, settings locations, honesty rule).
- **Generator:** `scripts/generate-feature-knowledge.mjs` turns it into
  `functions/api/featureKnowledge.generated.ts`
  (`FEATURE_KNOWLEDGE_SUMMARY`). **Never edit the generated file by hand** —
  edit `AI-SUMMARY.md`, re-run the script, commit both.
- **Injection:** both system prompts include it — ordinary chat
  (`systemInstruction` in `functions/api/[[path]].ts`) and agentic turns
  (`systemPrompt` in `functions/api/agenticAssistant.ts`), always before
  the selected-language instruction (which stays last). Developer-mode
  prompts are intentionally untouched.
- **CI guard:** the `Feature Knowledge Sync` job in
  `.github/workflows/required-checks.yml` regenerates the file and fails
  on any diff, so summary and generated prompt can never drift apart.
- **Rule for every feature PR:** if your change adds/removes a user-visible
  capability, update `docs/AI-SUMMARY.md` + regenerate in the same PR
  (next deploy, the model auto-knows the new feature). This file remains
  the detailed engineering inventory; `AI-SUMMARY.md` is its machine-fed
  twin. Keep both in the same PR or CI/review will catch the drift.
- **Hardcoded Badboy007 identity** (branch
  `feat/hardcode-badboy007-identity-prompt`): the protected source
  `prompts/badboy007-system-prompt.md` is generated into
  `functions/api/badboy007Identity.generated.ts` by
  `scripts/generate-identity-prompt.mjs` (identity section only — the
  agent Permission Rules section is excluded) and injected into both
  system prompts **after** the custom personality and before the
  language instruction, so no personality text can override who Badboy
  is. The `Identity Prompt Sync` CI job fails on drift. Editing the
  protected source file itself still requires explicit Owner permission
  and a draft PR; wiring it into runtime (this) does not edit it.

## 12. How to add a feature (the loop that keeps this file true)

1. Read this file + `docs/NEW-FEATURE-CHECKLIST.md` before coding.
2. Implement on a dedicated branch; open a **draft** PR.
3. Update the matching section above + add an Update Log row **in the
   same PR**. Tick the PR-template checkbox. If the change is
   user-visible, also update `docs/AI-SUMMARY.md` and regenerate
   `functions/api/featureKnowledge.generated.ts` (§11).
4. Report in Bangla: files inspected/changed, root cause, fix, tests
   with real results, typecheck/build, CI separately. Owner merges.

## Update Log

| Date | PR | Change recorded here |
| --- | --- | --- |
| 2026-12-13 | #212 | CI check plan created (`docs/CI-CHECK-PLAN.md`); stale check lists corrected |
| 2026-12-13 | #213 | Six required checks recreated (`required-checks.yml`, `.gitleaks.toml`) |
| 2026-12-13 | #214 | Wakeword duplicate const fix (Android APK compile) |
| 2026-12-13 | #215 | ktfmt plugin removed from release workflow included build |
| 2026-12-13 | #216 | Groq 3-key pool for chat + voice (`groqProvider.ts`) |
| 2026-12-13 | #204 | Chat chain timing 0/1/2s+Gemini 3s+Groq 5s; friendly fail message; wake bubble restore + live bubble status |
| 2026-12-14 | #217 | Permanent plugin seeding (all variant jars) + Gradle cache hygiene, release + CodeQL |
| 2026-12-14 | this PR | Knowledge base created (Owner mandate: AI auto-learns every feature) |
| 2026-12-14 | #223 | AI auto-knowledge system (§11): AI-SUMMARY.md → generated prompt injection + CI sync job; ordinary Server AI chat is now Groq-only (§2) |
| 2026-12-14 | feat/hardcode-badboy007-identity-prompt | Protected identity prompt wired into both system prompts (generated + CI sync); runtime previously never read `prompts/badboy007-system-prompt.md` |
| 2026-12-15 | feat/voice-reliability-2026-12-15 | Voice reliability audit PR-B (V1–V7): `onStopped` speech settlement, retained recording retry, 45s Worker transcription budget + 504, SSML `xml:lang` derivation, single 22s speech timeout, Android version compatibility rule + wake-restore docs |
| 2026-12-16 | feat/voice-reliability-2026-12-15 | Audit follow-up: consent-gated retry + cached-clip discard on consent revoke, playback ownership across answer switches (chat + developer chat), retry control/error separated from general chat errors, request-entry transcription budget + timeout classification |
| 2026-12-16 | feat/screen-monitoring-2026-12-14 | Mandatory `screen_context_type` (`multi`\|`single`) deep-link provenance contract + fail-loud drop on absent/invalid/legacy `screen_context_keep` links (§5); `appendScreenContextToDraft` full-boundary guard and explicit `keepPolicy` on append |
| 2026-12-16 | fix/mobile-startup-fallback | Capability-check native `window` before listening to page lifecycle (§10), and render `ErrorFallback` with a static palette outside `AssistantProvider` so startup errors are no longer masked (§10) |
| 2026-12-17 | fix/main-security-ci-batch | Terminal hardening (§4): server-side command allowlist/denylist in Worker + Node mirror, redacted command/payload logs, `redirectOutputToLogcat:false`, app-local IPC shutdown (no cleartext/token HTTP), loopback-only `network_security_config` + backup exclusion plugin, preview per-PR D1 provisioning/API cleanup |
| 2026-12-22 | #244 | Capability chat and adapter safety: opt-in capability intent routing, per-operation OpenAPI selection, connected MCP blocked from chat auto-run, honest unsupported fallback, visible run results; paginated untrusted-framed capability_list, Groq tool-mode fallback, and authenticated read-only local OmniRoute capability bridge |
| 2026-12-23 | #252 | Removed OpenRouter and promoted Groq: server-managed agentic stages/final answers use Groq `qwen/qwen3.8-27b` with Gemini fallback, tool/multi modes require Groq, mobile Local OmniRoute backup uses the Groq provider key/model, and retired provider/model/host settings migrate to Server AI + Groq |
