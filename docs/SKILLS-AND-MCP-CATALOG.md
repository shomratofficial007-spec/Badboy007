# Badboy007 — Skills & MCP Catalog (Implemented)

> **Status:** All 12 capability categories are implemented as **first-party internal Badboy skills** wired into the Universal Capability Layer, discoverable/toggleable in the Capabilities API + mobile UI, and included in the automatic Main Chat + Developer Mode auto-skill prompt pack.
> **Runtime:** `GET /api/capabilities/catalog` · `GET /api/capabilities/internal-skills` · `POST /api/capabilities/internal-skills/:id/toggle` · `POST /api/capabilities/internal-skills/sync` · internal capability registration/run through `/api/capabilities` · device bridge `/api/internal-skills/jobs/*`.
> **Mobile:** Internal skills are listed on the Capabilities screen with risk, approval requirement, configured/unconfigured status, tool count, and an Owner & user toggle. Internal capabilities can be created and run from the same screen; read-only operations run without approval, side-effecting operations always ask for Owner & user approval.
> **Not external MCP servers:** none of the 12 internal skills require or auto-download a third-party extension or MCP server. Connected MCP and OpenAPI adapters remain optional and continue to work.

## D1 metadata sync (ai_skills)

Internal skills auto-sync to D1 (`ai_skills`) on Owner-authenticated requests. Add a new skill to `registry.ts` → next sync inserts it for every owner. Migration is schema-only (`migrations/0008_ai_skills_sync.sql`); no manual INSERT. `ai_skills` stores metadata only; owner endpoints/keys remain in owner config, never in `metadata_json`. Enable/disable remains in `internal_skill_settings`. Contract: [`docs/D1-INTERNAL-SKILLS-SYNC.md`](./D1-INTERNAL-SKILLS-SYNC.md).

- Explicit: `POST /api/capabilities/internal-skills/sync` (verified Owner auth).
- Lazy (throttled): on `GET /api/capabilities/internal-skills` when row count < registry size.

## Architecture (Universal Capability Layer cascade)

1. **Connected** — real remote MCP (Streamable HTTP, JSON-RPC)
2. **Adapter** — declarative OpenAPI-style adapter
3. **Internal** — first-party Badboy implementation (`functions/api/internalSkills/` + device modules under `artifacts/mobile/lib/assistant/internalSkills/`)
4. **Synthesized (legacy saved rows only)** — declarative skill from whitelisted `PRIMITIVE_TOOLS`; kept readable/runnable for capabilities already saved, but **no longer advertised in the catalog** because `resolveCapability` has no registration/synthesis path for it.

Resolution prefers a matching connected MCP, then adapter, and falls back to a matching internal skill by id, name, Bangla name, alias, or category. Unknown providers still fail honestly with the existing "cannot be safely synthesized" error.

Security invariants remain:
- Declarative/constant data only (no eval / dynamic code loading)
- Shared SSRF guard (`capabilityGuard.ts`) on all outbound fetches, https-only, private/loopback/metadata hosts rejected
- External content framed with `wrapUntrusted`
- Side-effecting / high-privilege or approval-required tools require **Owner & user** approval; the Worker enforces this independently of the app
- Disabled internal skills are rejected by the service layer
- Credentials never in D1, specs, logs or API responses; provider-backed skills only expose configured/unconfigured status
- Chat never auto-runs write, MCP, or side-effecting internal tools; those stay in the Capabilities screen flow
- No OpenAI/GPT providers or models anywhere

## Jarvis Phase 2 notification & routine infrastructure

Jarvis proactive alerts use the same owner-scoped Worker/D1 rules as capabilities (no external MCP server): `jarvis_push_tokens` stores Expo tokens, `jarvis_pending_alerts.dedupe_key` prevents duplicate alerts, and `jarvis_routines.config_json` holds the morning briefing window and `deadline_threshold.hours`. Scripts and docs for real-device push are in [`JARVIS-PHASE2-DEVICE-PUSH-BN.md`](./JARVIS-PHASE2-DEVICE-PUSH-BN.md). Remote push requires Owner EAS/FCM/APNs and `EXPO_PUSH_ENABLED=true`; otherwise the pending-queue fallback is the real behavior and `delivered_at` is set only by in-app fetch.

## The 12 first-party internal skills

| id | Name (BN) | Preferred source | Allowed sources | Risk | Approval | Execution | Configuration |
|----|-----------|------------------|-----------------|------|----------|-----------|---------------|
| `file_management` | File Management (ফাইল পরিচালনা) | internal | internal, connected, adapter | high_privilege | required | Worker D1 virtual workspace + device sandbox (`device_list_files`, `device_read_file`) via bridge | works out of box |
| `web_information` | Web & Information Gathering (ওয়েব ও তথ্য সংগ্রহ) | internal | internal, connected, adapter | read_only | not required | Worker guarded `webfetch`/`open_page` + configured search for `websearch` | `webfetch` works out of box; search requires server search provider binding |
| `image_video_generation` | Image & Video Generation (ছবি ও ভিডিও তৈরি) | internal | internal, connected, adapter | side_effect | required | Worker provider adapter | **unconfigured** until `INTERNAL_IMAGE_VIDEO_ENDPOINT` + `INTERNAL_IMAGE_VIDEO_TOKEN` Worker bindings exist |
| `browser_control` | Browser Control (ব্রাউজার নিয়ন্ত্রণ) | internal | internal, connected, adapter | high_privilege | required | Device in-app WebView controller via authenticated bridge | works out of box; real execution needs mounted WebView host; screenshot fails honestly when unavailable |
| `mini_app_development` | Mini-App Development (মিনি অ্যাপ তৈরি) | internal | internal, connected, adapter | high_privilege | required | Device app-private sandbox registry via bridge (create/validate/run/sign/install) | works out of box; device-held signing key in SecureStore; local sandbox only, not Android APK install |
| `reverse_engineering` | Reverse Engineering (রিভার্স ইঞ্জিনিয়ারিং) | internal | internal, connected, adapter | high_privilege | required | Worker static metadata analyzer + device sandboxed package inspection via bridge | works out of box; static only, never executes packages, output redacted and untrusted |
| `pet_pack` | Pet Pack (পেট প্যাক) | internal | internal, connected, adapter | side_effect | required | Device deterministic pixel-art SVG/PNG/GIF generator + Jarvis floating assistant controls via bridge | works out of box; needs overlay permission for floating bubble |
| `language_translation` | Language / Interface Translation (ভাষা অনুবাদ) | internal | internal, connected, adapter | read_only | not required | Worker internal English/Bangla dictionary fallback or configured translation adapter | fallback works out of box; broader pairs need `INTERNAL_TRANSLATION_ENDPOINT` + `INTERNAL_TRANSLATION_TOKEN` |
| `ui_design` | UI Design (ইউআই ডিজাইন) | internal | internal, connected, adapter | side_effect | required | Worker deterministic design-time spec + HTML/React/React Native scaffold | works out of box; text output only, never auto-executed or deployed |
| `content_classification` | Content Classification (কনটেন্ট শ্রেণীবিভাগ) | internal | internal, connected, adapter | read_only | not required | Worker deterministic rule classifier | works out of box, no provider |
| `subagent` | Sub-agent (সাবএজেন্ট) | internal | internal, connected, adapter | side_effect | required | Worker bounded plan/gather/summarize orchestrator (isolated from Chat/Voice routing) | works out of box; live sources need configured search or supplied URLs |
| `session_worktree` | Session & Worktree Management (সেশন ও ওয়ার্কট্রি পরিচালনা) | internal | internal, connected, adapter | high_privilege | required | Worker D1 session metadata registry + safe worktree plans; no shell/git execution | **unconfigured** until `INTERNAL_DEVTOOLS_ENABLED=true` Worker binding is set |

Every tool is registered in `functions/api/internalSkills/registry.ts`; catalog risk/approval/name fields are checked against the registry by tests.

## Device bridge (authenticated Worker ↔ phone)

Device-backed tools never require an external server; the Worker queues a durable job and the signed-in app executes it:

1. `enqueueInternalSkillJob` stores a bounded job in D1 `internal_skill_jobs`.
2. The app polls `GET /api/internal-skills/jobs/next` (verified Owner auth, app active) using the same authenticated request helper as other owner routes.
3. Device handlers under `artifacts/mobile/lib/assistant/internalSkills/handlers.ts` execute the matching tool and return bounded JSON output.
4. The app posts the result to `POST /api/internal-skills/jobs/:id/result`; the job becomes `completed` or `failed` and duplicate results are rejected.
5. `GET /api/internal-skills/jobs/:id` lets the owner inspect a job's state.

Direct device hooks are supported in tests/in-process runtimes; otherwise the tool call returns a queued job descriptor honestly instead of pretending the device action already happened.

## Built-in auto-skills (Main Chat + Developer Mode)

All 12 categories are automatically injected as routing/workflow guidance into the system prompt used by Main Chat and Developer Mode (Worker agentic route, Worker chat route, mobile configured-provider route, and on-device Local OmniRoute):

- Code-level only; no D1 seeding.
- Auto-skills never grant tools or bypass the server allowlist/approval rules. Guidance is aligned with the first-party internal skills and honest about disabled/unconfigured skills, approval requirements and device-bridge availability.
- `Reverse Engineering (extension_rea)` is not bundled, downloaded, or installed automatically; its guidance points to the built-in internal `reverse_engineering` skill and never claims an APK/file was analyzed without real tool output.
- Model-only skills such as translation, classification, and UI design text still work directly without any tool call.

## API

```http
GET  /api/capabilities/catalog
GET  /api/capabilities/internal-skills
POST /api/capabilities/internal-skills/sync
POST /api/capabilities/internal-skills/:id/toggle     { "enabled": boolean }
GET  /api/internal-skills/jobs/next
GET  /api/internal-skills/jobs/:id
POST /api/internal-skills/jobs/:id/result            { "ok": boolean, "output"?: string, "error"?: string }
```

All routes require verified Owner authentication. Responses never include secrets; only boolean configuration status and safe metadata are returned.

## Files

| Path | Role |
|------|------|
| `functions/api/capabilityCatalog.ts` | 12-category catalog; `internal` preferred, allowed sources match resolver support, no `synthesized` advertisement |
| `functions/api/capabilityGuard.ts` | Shared SSRF-safe outbound fetch helpers |
| `functions/api/capabilityFraming.ts` | Shared `wrapUntrusted` framing |
| `functions/api/capabilityErrors.ts` | Shared `ApprovalRequiredError` |
| `functions/api/internalSkills/` | Worker registry, service/validation, HTTP routes, D1 bridge, settings and 12 skill modules |
| `functions/api/internalSkills/sync.ts` | Registry → `ai_skills` INSERT OR IGNORE sync + throttled lazy helper |
| `functions/api/internalSkills.test.ts` | Registration, catalog alignment, resolver end-to-end, approval, bridge, unconfigured, SSRF/framing, secret-grep tests |
| `functions/api/internalSkillsSync.test.ts` | D1 sync idempotency, auth, auto-add, throttle, no-secrets tests |
| `functions/api/capabilities.ts` | Universal Capability Layer with `internal` source/fallback/run/chat handling |
| `functions/api/autoSkills.ts` | 12 auto-skill definitions + bounded prompt builder |
| `migrations/0007_internal_skills.sql` | Additive internal settings/jobs/workspace/dev-session tables + capability table rebuild allowing `internal` |
| `migrations/0008_ai_skills_sync.sql` | Schema-only `ai_skills` (+ optional `ai_skill_runs`) metadata tables |
| `docs/D1-INTERNAL-SKILLS-SYNC.md` | Locked contract for D1 `ai_skills` metadata sync |
| `artifacts/mobile/lib/assistant/internalSkills/` | Device sandbox, files, browser controller, mini-apps, package inspection, pet assets, dispatcher, authenticated job poller |
| `artifacts/mobile/components/InternalBrowserHost.tsx` | Hidden WebView host attached to browser controller |
| `artifacts/mobile/lib/assistant/capabilities.ts` | `internal` source, internal skill list/toggle, approval detection |
| `artifacts/mobile/app/(tabs)/capabilities.tsx` | Internal skills list/toggle + internal run flow |
| `artifacts/mobile/app/_layout.tsx` | Starts authenticated device job polling while signed in and app active |
| `artifacts/mobile/lib/assistant/internalSkills.test.ts` | Device-side internal skill unit tests |
| `artifacts/mobile/__tests__/capabilities.screen.rntl.test.tsx` | Capabilities screen tests including internal skill discovery/toggle/approval flows |

## Jarvis Phase 3 (voice-first, no new skill or migration)

Phase 3 adds voice-first behavior on top of the existing 12 internal skills and Universal Capability Layer; it does **not** add a skill, endpoint, MCP server, or D1 migration.

| Path | Role |
|------|------|
| `artifacts/mobile/lib/assistant/jarvisVoicePhase3.ts` | Pure helpers: barge-in gate (`decideBargeIn` + real-onset `hasRealSpeechOnset`), Jarvis voice locale (`resolveJarvisVoiceLocale`), proactive speech gate (`decideProactiveSpeech`: ambient-only), foreground-listening gate (`shouldKeepForegroundListeningLoop`), bubble `action=listen` parsing, unified typed/voice submission helper, focused-alert lookup, pronunciation dictionary + JSON parser |
| `artifacts/mobile/lib/assistant/jarvisAlertDelivery.ts` | Shared single-flight `GET /jarvis/alerts/pending` + alert-id dedupe + proactive speech at the delivery point; used by `JarvisAlertBanner` and `jarvis-mode.tsx` so the banner cannot consume an alert before Jarvis Mode can speak it. Busy inputs are real: chat/dictation user-speaking state and the user Recording/Meeting Mode setting. Summaries spoken while TTS is busy wait in a bounded in-memory queue (`pumpSpeechQueue`) and play in order once playback settles — they never interrupt a playing reply |
| `artifacts/mobile/app/(tabs)/index.tsx`, `app/developer-chat.tsx` | Unified typed/voice flow: both chats call `jarvisClient.ask` first; `no_route`/failure falls back to the existing chat pipeline. Both apply the resolved Jarvis TTS locale + pronunciation dictionary. Approval gates are unchanged — `needs_approval` replies are only displayed, never auto-approved |
| `artifacts/mobile/components/settings/SettingsVoiceSection.tsx` | Barge-in / Speak Alerts / Jarvis listening / Recording-Meeting toggles, Jarvis voice-language picker, pronunciation dictionary JSON editor (persisted via AssistantSettings) |
| `artifacts/mobile/app/jarvis-mode.tsx` | Focused alert from notification `alertId`; delivery/speech via the shared `jarvisAlertDelivery` module |
| `artifacts/mobile/app/jarvis.tsx`, `(tabs)/index.tsx` | Bubble deep link `badboyai://jarvis?action=listen` forwards to chat, stops playback and starts listening; foreground-listening loop wired in Chat screen (mode + setting + foreground only, stops on mode/setting/foreground exit or user stop) |
| `artifacts/mobile/modules/badboy-wakeword/.../WakeWordPlaybackGate.kt`, `BadboyWakeWordModule.kt`, `BadboyWakeWordService.kt` | Additive native barge-in flag (default ON, matching JS; `_layout` syncs the persisted setting at app start), measured energy/voice-band speech onset in the wake event; existing wake-word playback gate behavior otherwise preserved |
| `artifacts/mobile/modules/badboy-device/.../FloatingAssistantService.kt`, `VoiceWidgetLayoutPolicy.kt` | Additive bubble mic button that sends the listen deep link; drag/tap/long-press behavior preserved |
| `functions/api/agenticAssistant.ts`, `functions/api/[[path]].ts`, `artifacts/mobile/lib/assistant/api.ts`, `localOmniRouteCore.ts` | `JARVIS_CODE_SWITCH_INSTRUCTION` injected before the selected-language instruction in Main Chat and Developer Mode, typed and voice |
| `functions/functions.test.ts`, `functions/api/agenticAssistant.test.ts` | Prompt tests: code-switch guidance present for both chats and explicit bn/en/hi locales; Jarvis routine endpoints fail closed with 401 without owner credentials |

Honest limit: automatic recording/meeting detection from the OS is not implemented on mobile — `jarvisRecordingMode` is an explicit owner setting. User-speaking for proactive speech comes from real session/dictation state. No production D1 migration was added.

## Change policy

- Adding/changing a category → update `capabilityCatalog.ts`, `functions/api/internalSkills/registry.ts`, tests, `functions/api/autoSkills.ts`, mobile `autoSkills.ts`, both docs and regenerate `functions/api/featureKnowledge.generated.ts` in the same PR.
- Catalog `allowedSources` must only list sources `resolveCapability` truly supports; never advertise an unimplemented synthesis path.
- Device actions always go through the authenticated Worker↔device bridge; never invent a device result on the Worker.
- Never hardcode provider URLs, API keys, or identity text into the catalog or internal skills.
- New skills added to `registry.ts` auto-insert into `ai_skills` on the next Owner sync; no migration seed INSERTs.

*Updated 2026-12-31 — D1 `ai_skills` auto-sync implemented (schema-only migration + Owner-auth explicit/lazy sync).*
