# Badboy AI — Project Worklog & Cloudflare-Only Migration

> This file is the durable project handoff and work memory. Update it in every substantial PR so work can resume from repository evidence rather than chat history.
>
> **Repository:** `shomratofficial007-spec/Badboy-VS-Versel-Ai`  
> **Canonical branch:** `main`  
> **Architecture decision (owner-approved, 2026-11-20):** Cloudflare is the only hosting/backend platform. Remove Netlify Functions and the standalone Express API completely. Do not preserve them as fallback deployments.

## 1. Non-negotiable engineering rules

1. Preserve existing working Badboy AI features and user data.
2. No invented code, fake implementations, placeholder success states, or unverified claims.
3. Every defect must have a reproducible observation, root cause, severity, file/path evidence, fix, and regression test.
4. Report build, typecheck, unit, integration, security, and CI results separately. Never treat PR creation or a green partial workflow as proof that the whole app works.
5. Keep this worklog current with verified changes, test evidence, outstanding blockers, and next actions.
6. No production deploy, secret rotation/deletion, or destructive production-data action without separate explicit owner approval. Repository PR/branch work is authorized.
7. The only repository in scope is this repository. Do not switch to `BADBOY-AI-MANAGER-c` or `Voice-Memory-Assistant-net`.

## 2. Canonical target architecture

**One Cloudflare deployment path.** The current root configuration indicates the intended target is a Cloudflare Worker with static Expo web assets and API routes:

- Root config: `wrangler.json`
- Worker entry: `functions/api/[[path]].ts`
- Static asset output: `artifacts/mobile/dist`
- D1 binding: `AGENT_DB`, database name `badboy-agent-db`
- Existing deploy workflow: `.github/workflows/deploy-cloudflare.yml`
- Root deploy script: `pnpm deploy` → `wrangler deploy --config wrangler.json`

The root Worker config and production workflow are the current canonical deployment evidence. Do not create a second Cloudflare Pages deployment path unless a concrete technical requirement proves it necessary and the owner approves it.

## 3. Owner-approved removals

These are explicit requirements, not optional cleanup:

- Remove the Netlify Functions runtime and configuration.
- Remove the standalone Express API service and its deployment/build dependencies.
- Remove Netlify-specific redirects, function routing, environment instructions, and CI references.
- Remove the stale `voice-memory-assistant-net` Pages project reference and obsolete nested Wrangler Pages config.
- Route all frontend API traffic to the canonical Cloudflare Worker API.
- Retain and validate the root Cloudflare Worker, D1, assets, auth, AI provider, voice, memory, and developer-agent functionality.

Do not simply delete files by name. First trace imports, workspace membership, build scripts, lockfile references, CI workflows, docs, API callers, and shared code. Move/reuse shared logic in the Worker where required, then remove the alternate runtime. Regenerate the pnpm lockfile with pnpm and verify the complete workspace.

## Current verified state — 2026-12-05 (PR #169 audit follow-ups)

- **Default branch:** `main` @ `81c8d2b` (merge of PR #168). No production deploy was run from this work.
- **Draft PR:** [#169](https://github.com/shomratofficial007-spec/Badboy007/pull/169) `fix/pr-11-20-audit-followups`, latest head `416d0a2`. Not merged and not deployed; merge requires explicit Owner approval and every required check to pass. Final CI: 37 pass / 0 fail / 2 skipped.
- **OpenRouter fallback:** `recursive/flint-v1.0:free` was retired from the live catalog after the 2026-11-30 snapshot. The fallback now uses the live `recursive/flint-v1.1:free`, v1.0 is kept in `RETIRED_OPENROUTER_MODEL_IDS`, and an opt-in live-catalog test (`CHECK_OPENROUTER_CATALOG=1`) verifies every fallback ID against `https://openrouter.ai/api/v1/models` without making normal CI depend on the network.
- **Worker TTS:** the Fish Audio fallback no longer receives an Edge-TTS voice name. `selectedVoice` is not a Fish Audio voice identifier; Fish accepts the request without `voice`.
- **Web voice input:** browsers without `SpeechRecognition` (for example Firefox) now fall back to a bounded MediaRecorder capture that reuses `transcribeAudio`; Chrome/Edge/Safari keep the existing Web Speech path. The fallback is web-only, rejects oversized clips before upload, releases the microphone on screen unmount, and now has RNTL coverage for the success and empty-transcript paths.
- **Cleanup:** unused `BrowserSpeechRecognition` type declarations were removed from the chat screen.
- **Final CI (head `70b4a9f`):** 37 checks pass / 0 fail / 2 skipped; release APK build passed after one rerun (transient Kotlin plugin resolution failure); debug APK passed; Coverage Validation passed; Upstream Workflows passed.
- **Local verification (this snapshot):** Worker `node:test` 273 pass / 0 fail / 1 skipped (the opt-in live-catalog test); live-catalog mode 5/5 pass; mobile `node:test` 415 pass; mobile and Worker TypeScript pass; ESLint on changed files passes; Expo web export passes.
- **Not verified here:** real Android-device voice/STT/TTS QA, real Firefox/Safari microphone capture against the deployed Worker, and a live Fish Audio request (no provider key was used).
- **APK release path:** `.github/workflows/android-apk-free.yml` now has a `workflow_dispatch`-only `publish-release` job. It never publishes automatically; the Owner must start the workflow with `publish_release=true` and a `vX.Y.Z` tag. The APK is a sideload build, not a Play-signed artifact.
- **Policy trade-off still open:** `usesCleartextTraffic` and `SYSTEM_ALERT_WINDOW` remain because removing them would break private-LAN Local OmniRoute and the Jarvis floating assistant. Both are documented as Owner decisions, not silently changed.

## Current verified state — 2026-11-30 (audit snapshot)

This snapshot supersedes the earlier 2026-11-30 snapshot in this file. Check counts below are the latest unique check names/attempts observed for each exact PR head during this audit. GitHub reported zero check-run head-SHA mismatches for all five open PRs. Counts are not a merge approval.

- **Default branch:** `main`, exact SHA `0d2fa016884f3cc28b154013d03053aacfa0f131`. PR #147 (on-device Tarmac provider and agentic fallback) merged on 2026-11-29 at 21:02 UTC; its merge commit is the current main SHA.
- **Open PRs:** #148–#152, all based on the same main SHA. GitHub currently reports `mergeable=true` for each, but none is merge-ready because required checks are failed, pending, queued, or skipped.
- **Check accounting:** the counts below are unique check names after selecting the latest attempt for each name on the exact head SHA. `queued`, `in_progress`, and `skipped` are not successes.

| PR | Branch / latest head SHA | Changed files | Latest check snapshot | Merge-ready |
|---|---|---:|---|---|
| [#148](https://github.com/shomratofficial007-spec/Badboy-VS-Versel-Ai/pull/148) | `feat/tarmac-autoprovision-device-default` / `276bf8100cd18872ae9cad013c78d5f76299d1d4` | 2 | 19 success, 5 failure, 3 in progress, 5 queued, 1 skipped | No |
| [#149](https://github.com/shomratofficial007-spec/Badboy-VS-Versel-Ai/pull/149) | `docs/audit-refresh-2026-11-30` / `b8b96acb17bd74d719d2351f58ac62b341e25d95` (before this worklog follow-up) | 3 | 12 success, 5 failure, 1 in progress, 11 queued | No; draft |
| [#150](https://github.com/shomratofficial007-spec/Badboy-VS-Versel-Ai/pull/150) | `audit/fix-sarif-upload-permissions-2026-11-30` / `cf3f27a5a16302253e935e8619d0526f43591b0f` | 4 | 12 success, 2 failure, 3 in progress, 13 queued, 1 skipped | No |
| [#151](https://github.com/shomratofficial007-spec/Badboy-VS-Versel-Ai/pull/151) | `feat/tarmac-connection-diagnostics-2026-11-30` / `f9bd1e7ff01c63753cc92e716a8894573465f4a4` | 4 | 10 success, 2 failure, 6 in progress, 14 queued, 1 skipped | No |
| [#152](https://github.com/shomratofficial007-spec/Badboy-VS-Versel-Ai/pull/152) | `security/harden-pr-agent-workflow-2026-11-30` / `f4ee8225a0f8c57cd9bf17847e60023cae23a4fa` | 2 | 2 success, 2 failure, 3 in progress, 22 queued, 1 skipped | No |

### PR-specific implementation and test evidence

- **PR #148 — Tarmac fresh-install default:** sets new installs to Tarmac `http://127.0.0.1:8000/v1`, model `best`, while preserving explicitly saved providers. Local OmniRoute stays disabled by default and outside the Tarmac fallback chain. The exact-head Build and Test job completed successfully: 220 functions tests and 336 mobile tests; lint, typecheck/build, Expo web build, Wrangler dry-run, workspace tests, and local-only D1 migration validation ran in the workflow. Mobile checks and SonarCloud passed. Detekt and Semgrep fail because the base-branch workflows lack `actions: read`; CodeQL Actions/JavaScript SARIF publication reports Code Scanning disabled; Required Validation fails upstream. Android APK work remains in progress/queued and Coverage Validation is skipped. A prior commit in this private PR history contained a credential-like bootstrap literal; it is absent from current source, but whether it was ever live is unverified. Secret Scan is not complete on the latest observed check set. No rotation or history rewrite was performed.
- **PR #149 — documentation refresh:** corrects the main-branch Android guide, which still described a Cloudflare Pages build, to the root Cloudflare Worker/Expo asset build. It also refreshes the security-tool guide and worklog. Build and Test completed successfully with 220 functions tests and 335 mobile tests; SonarCloud and other completed validation checks passed. CodeQL uploads, Detekt, Semgrep, and Required Validation remain failed; additional checks are queued. This follow-up commit updates the worklog again; all checks must be re-evaluated on the new PR head.
- **PR #150 — SARIF permission correction:** adds only `actions: read` alongside existing `contents: read` and `security-events: write` to Detekt and Semgrep, plus a two-workflow permission regression test. Build and Test completed successfully with 220 functions tests and 335 mobile tests; Mobile checks and SonarCloud passed. Logs show Semgrep completed 151 rules across 359 files with 0 findings, but the SARIF upload failed because GitHub Code Scanning is disabled for this private repository. Detekt SARIF upload fails for the same repository feature limitation. This PR fixes the missing workflow-metadata permission but does not resolve the owner-side Code Scanning blocker.
- **PR #151 — Tarmac connection diagnostics:** adds explicit missing-key/untested/checking/connected/failed feedback and actionable API-key or Termux loopback guidance without changing routing or making an extra network request. Its Build and Test job log completed successfully with 220 functions tests and 337 mobile tests; Mobile checks and SonarCloud passed. The overall latest check set is still incomplete. Detekt/Semgrep failures come from the base branch's missing `actions: read`; CodeQL upload remains subject to Code Scanning being disabled. Physical-device connectivity is not verified.
- **PR #152 — PR-Agent workflow hardening:** restricts comment-triggered runs to owner-authored `/review` commands on PRs, removes `contents: write`, scopes the Gemini secret to the action step, and pins the PR-Agent image by immutable digest. Its latest check set has only two completed successes; Semgrep and Upstream Workflows failed because the base-branch Semgrep workflow still lacks `actions: read`. The PR-Agent job, CodeQL, Build and Test, APK, Secret Scan, and most validation jobs are still queued or in progress. No CI test result is claimed yet for this latest head.

### Cross-repository findings and blockers

- **CI/security — high:** main's `.github/workflows/detekt.yml` and `.github/workflows/semgrep.yml` omit `actions: read`. PR #150 contains the targeted correction and regression test. Because it is not merged, other PRs still run the old base-branch workflows.
- **Code Scanning — owner-side blocker:** CodeQL, Detekt, and Semgrep reach SARIF publication but GitHub reports “Code scanning is not enabled for this repository.” Do not treat scanner execution or Semgrep's 0 findings as a successful security check. Enabling Code Scanning/Advanced Security is a repository/plan configuration decision and was not changed.
- **Production deploy guardrail:** `.github/workflows/deploy-cloudflare.yml` deploys production on pushes to `main`. Merging a PR therefore has production-deployment implications. No PR was merged and no deployment was run.
- **Production D1 guardrail — high:** `.github/workflows/initialize-production-d1-migration-tracking.yml` has both `push` and `workflow_dispatch` triggers. Its job condition explicitly allows `github.event_name == 'push'`, bypassing `confirm_metadata_init`; the job then runs `CREATE TABLE IF NOT EXISTS d1_migrations` against production. This is a production D1 schema write, even though it does not apply application migrations. The existing worklog requires explicit owner review before any change or execution; no change or execution was made. The `migrate-production-d1.yml` workflow is manual and requires `confirm_production == true`; `check-production-d1-status.yml` is read-only and manual.
- **Architecture inventory:** the recursive main tree contains no `netlify.toml`, `netlify/functions/`, `artifacts/api-server/`, or nested `artifacts/mobile/wrangler.json` path. The root Worker remains the canonical backend and static asset host.
- **Access limitations:** branch-protection lookup returned 403; repository rulesets are unavailable on the current GitHub plan; Code Scanning/Dependabot alert inventory was not accessible. Do not claim those settings or alert inventories were verified.
- **Device validation:** no physical Android installation, Termux startup, Tarmac loopback connection, Bengali speech-accuracy, or background-audio test was run during this audit. CI does not prove those behaviors.
- **Feature stream:** no additional feature PR was created in this snapshot. The active PR set already covers Tarmac defaults (#148), Tarmac readiness diagnostics (#151), PR-Agent hardening (#152), CI SARIF permissions (#150), and documentation refresh (#149). Another overlapping feature would be speculative until these branches and owner-side blockers are resolved.

No PR was merged. No production deploy, remote D1 mutation, secret rotation, release, or destructive operation was performed.

## 4. Historical baseline observations (main at audit start, 2026-11-20; superseded)


Baseline commit inspected: `0664e673f145249e0ff2ff9b6d76c8145cb7d2b2`.

| ID | Severity | Verified observation | Evidence | Status |
|---|---|---|---|---|
| ARCH-001 | High | More than one backend/deployment model exists: root Cloudflare Worker, Netlify Functions, and a standalone Express API package. This conflicts with the owner-approved Cloudflare-only target. | `wrangler.json`, `netlify.toml`, `netlify/functions/`, `artifacts/api-server/package.json`, `artifacts/api-server/src/index.ts` | Open — migration required |
| DEP-001 | High | The mobile package deploy script targets Cloudflare Pages project `voice-memory-assistant-net`, while the root deploy script targets a Worker named `badboy-vs-versel-ai`. | `artifacts/mobile/package.json` deploy script; `artifacts/mobile/wrangler.json`; root `package.json`; root `wrangler.json` | Open — consolidate on root Worker |
| DOC-001 | Medium | `PORTABLE-DEPLOYMENT.md` contradicted the Worker-only architecture at the 2026-11-20 baseline. | Historical baseline: `PORTABLE-DEPLOYMENT.md` | Resolved later — the current file documents the root Worker path; separate stale Android-build/security-tool docs are tracked in the 2026-11-30 audit. |
| CI-001 | Medium | The deploy workflow deploys production on every push to `main`. PR merge therefore has production deployment implications. | `.github/workflows/deploy-cloudflare.yml` | Guardrail — do not merge/deploy without considering owner approval |
| SEC-001 | High (needs full trace) | Alternate Netlify/Express assistant routes exist and need security parity checked during migration; do not spend effort hardening runtimes that are being removed. | `netlify/functions/assistant-chat.mts`, `netlify/functions/assistant-voice.mts`, `artifacts/api-server/src/` | Open — migrate required protections to Worker, then remove alternates |

### Baseline configuration facts

- Root `wrangler.json` names the Worker `badboy-vs-versel-ai`, uses `functions/api/[[path]].ts`, serves `artifacts/mobile/dist`, and binds D1 as `AGENT_DB`.
- Root `package.json` has `deploy: wrangler deploy --config wrangler.json`.
- `.github/workflows/deploy-cloudflare.yml` runs `pnpm build` and `wrangler deploy --config wrangler.json` on pushes to `main`.
- `netlify.toml` configures `netlify/functions` and publishes the Expo web build.
- `artifacts/api-server/package.json` defines a separate Express-based Node service.
- `artifacts/mobile/package.json` defines `deploy: wrangler pages deploy ./dist --project-name voice-memory-assistant-net`.
- `artifacts/mobile/wrangler.json` separately names `voice-memory-assistant-net`.
- `PORTABLE-DEPLOYMENT.md` contains conflicting Netlify, Express, Pages, and Worker instructions.

## 5. PR history — verified status

- **PR #122** (`fix(security): require owner token on Netlify and Express APIs`) was closed without merging after the Cloudflare-only architecture decision.
- **PR #123** (Project Worklog & Cloudflare-Only Architecture) merged on 2026-11-21.
- **PRs #139, #142, and #143** merged on 2026-11-29. #139 improved Bengali transcription guidance and 502 fallback tests; #142 added reproducible transcription WER QA; #143 added upstream-abort regression tests to the required suites.
- **PRs #140 and #141** merged on 2026-11-28. #140 added the recorded-audio transcription QA matrix; #141 added exact-SHA changed-line coverage validation.
- **PR #147** (on-device Tarmac AI provider) merged on 2026-11-29. Its production Cloudflare deployment run is recorded in the 2026-11-30 current-state section.
- **PR #148** is the only open PR at the latest audit snapshot. Its current head, fixes, tests, and unresolved checks are recorded above. Do not merge until all required checks on the same latest head SHA are completed successfully and the credential-history follow-up is resolved.

## 6. Historical worklog for the initial audit — 2026-11-20

### Actions completed

- Created draft PR #123 as the durable worklog/architecture decision record: https://github.com/shomratofficial007-spec/Badboy-VS-Versel-Ai/pull/123
- Confirmed the target repository and default branch through GitHub.
- Inspected the root recursive Git tree (446 entries at the inspected baseline).
- Inspected root `package.json`, `pnpm-workspace.yaml`, `wrangler.json`, `.github/workflows/deploy-cloudflare.yml`, `netlify.toml`, `artifacts/api-server/package.json`, `artifacts/api-server/src/index.ts`, `artifacts/mobile/package.json`, `artifacts/mobile/wrangler.json`, and `PORTABLE-DEPLOYMENT.md`.
- Confirmed PR #122 existed and closed it unmerged after the owner's Cloudflare-only direction.
- Created this worklog on a documentation branch for durable project handoff.

### Not yet completed / not yet claimed

- No Netlify or Express code has yet been deleted.
- No API routes have yet been migrated from alternate runtimes.
- No pnpm lockfile regeneration has been run.
- No local clean install, build, typecheck, unit/integration test, Wrangler local runtime test, Android build, or APK installation test has been run in this audit session.
- No production deployment or Cloudflare secret change has been performed.
- Full source-level audit and complete CI failure analysis remain open.

## 7. Historical migration checklist (superseded by the current verified state above)

- [ ] Inventory all Netlify, Express, Pages, old project-name, and host-specific references across source, docs, CI, scripts, lockfile, and environment examples.
- [ ] Map every Netlify/Express route and behavior to an equivalent Cloudflare Worker route or prove it is obsolete.
- [ ] Preserve owner authentication, request validation/body limits, rate limiting, CORS policy, streaming cancellation, error semantics, health checks, and observability in the Worker.
- [ ] Update mobile API base URL/configuration to the Worker URL contract without hardcoding secrets.
- [ ] Remove Netlify Functions/configuration and Express service/package/configuration only after dependencies and callers are migrated.
- [ ] Remove obsolete nested Pages Wrangler config and stale `voice-memory-assistant-net` deployment command/references.
- [ ] Rewrite deployment documentation so Cloudflare Worker is the sole deployment path.
- [ ] Regenerate `pnpm-lock.yaml` with the repository's pinned pnpm version; verify workspace package graph.
- [ ] Add/adjust regression tests for all migrated routes, auth, SSE/stream disconnect, voice, memory, developer-agent, D1, and static assets.
- [ ] Run clean install, full typecheck, lint, unit/integration tests, `pnpm build`, Wrangler local validation/dev smoke tests, and Android build where applicable.
- [ ] Inspect all GitHub Actions checks and SonarCloud results; fix failures and report exact run IDs/links.
- [ ] Review final diff for unintended feature removal, leaked secrets, stale references, and generated-file drift.
- [ ] Only after verified checks and owner-approved deployment, confirm production behavior.

## 8. How to resume work in a new chat

1. Open this file first: `docs/PROJECT-WORKLOG.md`.
2. Check the latest commit on `main`, open PRs, and latest CI runs; this worklog may be older than the current repository state.
3. Update this file in the same PR as each meaningful implementation batch.
4. Continue the checklist from the first unchecked item. Do not assume a checkbox is complete without fresh repository/test evidence.
5. Keep the architecture Cloudflare-only unless the owner explicitly changes that decision.

## 9. Follow-up audit and implementation — 2026-11-20

### Fresh source evidence from the PR branch baseline

- functions/api/[[path]].ts is a real Cloudflare Worker entry with a default fetch handler and an ASSETS binding. It already contains owner-token verification before private API routes and implements the mobile-facing chat, agentic chat, transcription, speech, developer analysis, memory, research, and integration routing.
- The same Worker file also exported legacy PagesFunction adapters (onRequestOptions, onRequestGet, onRequestPost, onRequestDelete). These Pages-specific exports are not needed by the root Worker deployment.
- netlify/functions/assistant-chat.mts has no owner-token authentication; it accepts a chat payload and calls OpenRouter directly. This is a confirmed security parity gap in the obsolete runtime, not a reason to keep or harden Netlify.
- artifacts/api-server/src/app.ts mounts the Express router without an owner-authentication middleware. Its chat route is therefore a second unauthenticated API surface. The Worker already has a protected chat route and is the intended replacement.
- The Express API exposes /api/healthz, /api/assistant/chat, /api/assistant/speech, and /api/assistant/voice (the latter returns 501). The Worker implements health, chat, and speech; mobile code calls the Worker /assistant/speech route. The 501 voice placeholder has no equivalent mobile call in the inspected API client.
- netlify/functions/assistant-voice.mts is also a 501 placeholder. netlify/functions/healthz.mts duplicates the Worker health check.
- Mobile API calls resolve to the current app origin on web and the root Worker domain on native builds (artifacts/mobile/lib/assistant/ownerJsonRequest.ts); no API client reference to the Express or Netlify runtime was found in the inspected files.
- The old Pages config is artifacts/mobile/wrangler.json; the root Worker config is wrangler.json.

### Implementation in this PR branch

- Remove Netlify config/functions, standalone Express API source/package, its Dockerfile, and the nested Pages Wrangler config.
- Remove the obsolete Pages adapter exports and Pages-only declaration file from the Worker entry.
- Remove the mobile Pages deployment script so the only deploy command is the root Worker command.
- Remove the Express workspace importer from pnpm-lock.yaml. Package snapshots may remain until pnpm's canonical lockfile regeneration is run in CI/local tooling; do not claim the dependency graph is fully pruned until that verification completes.
- Rewrite PORTABLE-DEPLOYMENT.md to document only the root Cloudflare Worker architecture.

### Verification status

- Source changes are staged on this PR branch; CI, clean frozen install, lockfile regeneration, build, Worker runtime smoke tests, and Android APK validation are still required.
- No production deployment, Cloudflare secret change, or production D1 migration is performed.
- The implementation is not complete until all CI checks pass and the mobile APK is verified on a physical device.

### Additional Pages-build-path audit finding

- artifacts/mobile/scripts/build.js still invoked `wrangler pages functions build` after Expo web export and wrote a Pages `_worker.js` bundle. This was a hidden Pages deployment dependency missed by the initial filename-only cleanup. It is being removed so the Expo build emits static assets for the root Worker only.
- README-PORTABLE.txt, replit.md, and .env.example contained stale Express/Postgres/PORT deployment instructions; these are being aligned with Cloudflare Worker development and secrets.
- The root TypeScript project references the Cloudflare functions workspace and shared libraries only; no api-server TypeScript project reference was present.

### Worker-native test migration and lockfile evidence

- Removing Pages-specific exports exposed an existing test coupling: functions/functions.test.ts imported onRequestGet/onRequestPost from the Pages adapter. The tests now call the canonical handleApiRequest Worker handler directly and inject a test owner token only for protected routes; /api/auth/verify is exercised without token injection.
- Removed the stale generated functions/functions.test.js file, which still imported the deleted Pages handlers. The maintained source test remains functions/functions.test.ts.
- The repository's pnpm 10.8.1 lockfile refresh workflow was enabled for this branch and completed successfully (workflow run 44625061986). It regenerated the lockfile and removed the artifacts/api-server importer. The package snapshot section still contains some packages formerly used by Express; these are not importer dependencies and will be reviewed separately before claiming all transitive snapshots are pruned.
- The first CI runs were superseded/cancelled by subsequent commits; validation must be read from the latest PR head only.

### Replit post-merge hook safety finding

- .replit configured a post-merge hook that ran scripts/post-merge.sh. That script executed `pnpm --filter db push` after merges, which could mutate a database through DATABASE_URL and is incompatible with the Cloudflare D1-only target. Removed the automatic hook and its script; production D1 migrations remain controlled by the reviewed Cloudflare migration workflow.

### Legacy PostgreSQL package audit

- lib/db was an empty placeholder PostgreSQL package: its schema barrel exported no tables, its runtime opened a pg Pool from DATABASE_URL, and its drizzle config targeted PostgreSQL. The only previously observed consumer was the removed Express API package; the root TypeScript project reference was the remaining workspace reference. The canonical Worker uses Cloudflare D1 through AGENT_DB and migrations/ instead.
- Removing this unused PostgreSQL package and its root TypeScript reference eliminates the second database runtime rather than leaving a dead Postgres connection path beside D1.

### CI and lockfile evidence — 2026-11-20

- Lockfile refresh workflow run 44625061986 completed successfully: pnpm 10.8.1 regenerated pnpm-lock.yaml and its frozen-lockfile verification step passed.
- After removing the unused lib/db PostgreSQL package, the regenerated lockfile has no artifacts/api-server or lib/db importer and no Express, @types/express, cookie-parser, pino-http, pg, drizzle-kit, drizzle-zod, or esbuild-plugin-pino package snapshots.
- A CI run on an earlier PR head reported 151/154 Worker tests passing and a TypeScript failure caused by remaining rawOnRequestGet/rawOnRequestPost test references. The test adapter was corrected to call handleApiRequest directly for both raw unauthenticated cases and authenticated helper cases; the Pages adapter is no longer imported.
- The same build-script change preserves the public/_headers copy into artifacts/mobile/dist while removing the Pages functions bundling command.
- PR validation runs created for the bot-authored lockfile refresh commit concluded action_required with zero jobs. This is not a passing test result; a new PR-synchronizing commit is required to obtain fresh executable checks on the final source head.
- All migration commits remain on this draft PR branch. No production deploy, Worker secret change, or production D1 migration has occurred.


## CI security-upload permission audit — 2026-11-30

- Audited open PR #148 at head `276bf8100cd18872ae9cad013c78d5f76299d1d4` and open PR #149 at head `1ea1c1261b76f97e2790cf942b6a0a134f7e9f80`.
- Detekt and Semgrep both completed their scans and generated SARIF. Semgrep reported 0 findings across 358 files using 151 rules. Their SARIF upload steps failed when CodeQL Action attempted to read the workflow-run metadata endpoint; the job token had `contents: read` and `security-events: write`, but no `actions: read`.
- Added the least-privilege `actions: read` permission to the Detekt and Semgrep workflows. A Vitest regression test asserts that both workflows retain `contents: read`, `security-events: write`, and the required `actions: read`.
- CodeQL is a separate blocker: the exact-head logs report that GitHub code scanning is not enabled for this private repository. The CodeQL workflow already declares `actions: read`; enabling repository code scanning/Advanced Security is an owner/plan setting and is not changed by this PR.
- Follow-up verification on PR #150 head `86fb1e6285ce19893eaf3e9957350053a213f570` confirms the new jobs now receive `Actions: read`. Detekt and Semgrep progress beyond the previous workflow-run metadata denial, but SARIF upload then fails because code scanning is disabled. Semgrep still completed 151 rules across 359 files with 0 findings; neither GitHub SARIF publication nor CodeQL is considered passed.
- PR #148 history contains a credential-shaped bootstrap literal in an earlier commit. The literal was removed from the current source by commit `446fd55c222ea0723f403273121fee53d4e4cb81`; the historical commit remains reachable from the private PR branch. Whether it was ever a live credential is unverified. No secret rotation or history rewrite was performed.
- No production deployment, production D1 migration, release, secret/config mutation, or PR merge was performed. Recheck all checks against each PR's latest head SHA before merge consideration.
