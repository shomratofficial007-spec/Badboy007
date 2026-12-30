# Badboy007 — Skills & MCP Catalog (Implemented)

> **Status:** All 12 capability categories are implemented as **first-party internal Badboy skills** wired into the Universal Capability Layer, discoverable/toggleable in the Capabilities API + mobile UI, and included in the automatic Main Chat + Developer Mode auto-skill prompt pack.
> **Runtime:** `GET /api/capabilities/catalog` · `GET /api/capabilities/internal-skills` · `POST /api/capabilities/internal-skills/:id/toggle` · internal capability registration/run through `/api/capabilities` · device bridge `/api/internal-skills/jobs/*`.
> **Mobile:** Internal skills are listed on the Capabilities screen with risk, approval requirement, configured/unconfigured status, tool count, and an Owner & user toggle. Internal capabilities can be created and run from the same screen; read-only operations run without approval, side-effecting operations always ask for Owner & user approval.
> **Not external MCP servers:** none of the 12 internal skills require or auto-download a third-party extension or MCP server. Connected MCP and OpenAPI adapters remain optional and continue to work.

## Future D1 metadata sync (separate PR)

A later D1 PR will add an additive `ai_skills` metadata table and sync routes. **Contract is locked** in [`docs/D1-INTERNAL-SKILLS-SYNC.md`](./D1-INTERNAL-SKILLS-SYNC.md). That PR must:

- Use migration `0008_ai_skills_sync.sql` (or higher) — do not edit or reuse `0007`.
- Read `INTERNAL_SKILLS` from `functions/api/internalSkills/registry.ts` (do not modify registry).
- Add only new files (`sync.ts`, `internalSkillsSync.test.ts`) and minimal hooks.
- Branch from `main` **after** this PR merges; do not use orphaned `feat/capability-catalog-*` branches.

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
| `functions/api/internalSkills.test.ts` | Registration, catalog alignment, resolver end-to-end, approval, bridge, unconfigured, SSRF/framing, secret-grep tests |
| `functions/api/capabilities.ts` | Universal Capability Layer with `internal` source/fallback/run/chat handling |
| `functions/api/autoSkills.ts` | 12 auto-skill definitions + bounded prompt builder |
| `migrations/0007_internal_skills.sql` | Additive internal settings/jobs/workspace/dev-session tables + capability table rebuild allowing `internal` |
| `docs/D1-INTERNAL-SKILLS-SYNC.md` | Locked contract for future D1 `ai_skills` metadata sync PR |
| `artifacts/mobile/lib/assistant/internalSkills/` | Device sandbox, files, browser controller, mini-apps, package inspection, pet assets, dispatcher, authenticated job poller |
| `artifacts/mobile/components/InternalBrowserHost.tsx` | Hidden WebView host attached to browser controller |
| `artifacts/mobile/lib/assistant/capabilities.ts` | `internal` source, internal skill list/toggle, approval detection |
| `artifacts/mobile/app/(tabs)/capabilities.tsx` | Internal skills list/toggle + internal run flow |
| `artifacts/mobile/app/_layout.tsx` | Starts authenticated device job polling while signed in and app active |
| `artifacts/mobile/lib/assistant/internalSkills.test.ts` | Device-side internal skill unit tests |
| `artifacts/mobile/__tests__/capabilities.screen.rntl.test.tsx` | Capabilities screen tests including internal skill discovery/toggle/approval flows |

## Change policy

- Adding/changing a category → update `capabilityCatalog.ts`, `functions/api/internalSkills/registry.ts`, tests, `functions/api/autoSkills.ts`, mobile `autoSkills.ts`, both docs and regenerate `functions/api/featureKnowledge.generated.ts` in the same PR.
- Catalog `allowedSources` must only list sources `resolveCapability` truly supports; never advertise an unimplemented synthesis path.
- Device actions always go through the authenticated Worker↔device bridge; never invent a device result on the Worker.
- Never hardcode provider URLs, API keys, or identity text into the catalog or internal skills.

*Updated 2026-12-30 — D1 sync contract linked; all 12 categories remain first-party internal skills with catalog alignment, Capabilities API/UI discovery and toggle, and an authenticated device bridge.*
