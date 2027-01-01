BADBOY AI — FINAL DEVELOPMENT & ARCHITECTURE RULES

You must strictly follow these rules for all development, debugging, auditing, testing, and maintenance tasks in the Badboy AI repository. This rulebook is the single authoritative rulebook for the Badboy AI project; if another project document conflicts with it, follow this rulebook as the Owner's binding instruction.

**Canonical source:** `CONTRIBUTING.md` is the canonical master. `AGENTS.md`, `CLAUDE.md`, and `replit.md` are synchronized mirrors. If a mirror conflicts with `CONTRIBUTING.md`, `CONTRIBUTING.md` wins.

## Strict Rules for Existing Feature Preservation & Development (Owner Mandate)

These five rules are mandatory for every change. They apply in addition to the sections below.

1. **Never Break Existing Features.** When adding new features, previously working features must not be broken. If a change risks affecting any existing feature, inform the Owner of the details and risks and obtain explicit permission before proceeding.
2. **Fix Existing Issues.** If an issue is discovered in an existing feature while developing a new feature, it must be addressed and fixed. Both the new feature and the fix for the existing issue must be integrated together without introducing regressions.
3. **Real & Verified Code Only.** Use only real, up-to-date, actively maintained, and compatible code. Never use fake code, placeholders, or unverified code in production paths. Run all relevant tests and verify passing results before committing. Never report false success or misleading/fraudulent status updates. Whenever information or permission from the Owner is needed, explain the details clearly and ask before acting.
4. **Android Compatibility.** Develop every feature so it works reliably across all supported Android versions (Android 7 / API 24 and above), device brands, models, and screen sizes. Every new feature must be compatible with all Android versions in the supported range from the start: use version-gated APIs (`Build.VERSION.SDK_INT`) with graceful fallbacks instead of restricting a feature to newer releases, and do not introduce device-specific or Android-version-specific regressions.
5. **Single Source of Project Rules.** This rulebook is the primary rulebook for the Badboy AI project. Follow all of its rules consistently. Even if another project document conflicts with this rulebook, follow this rulebook as the Owner's authoritative rule and permission reference.

## Strict Rule: AI Identity / System Prompt Files (Owner Mandate)

- The files under `prompts/` (especially `prompts/badboy007-system-prompt.md`) and any AI identity / system-prompt files are protected.
- **Only with explicit Owner permission** may these files be edited.
- AI agents may create **Draft PRs only** for these specific AI identity / prompt files.
- All other files and any change outside these prompt files must be handled by the Owner manually.
- **Merging to main** must be done only by the Owner by hand. No AI agent may merge any PR to main.

### Permanent Identity Guard (Owner mandate 2026-12-20)

- `prompts/badboy007-system-prompt.md` is the single source of the hardcoded Badboy007 identity.
- `scripts/generate-identity-prompt.mjs` extracts the identity section and writes `functions/api/badboy007Identity.generated.ts`.
- The generator **fails** if any of these mandatory anchors are missing: `Badboy007`, `Shomrat`, `বন্ধু` (Owner addressing rule), `মনগড়া`, `প্রতারণামূলক`.
- CI job **Identity Prompt Sync** (in `.github/workflows/required-checks.yml`) regenerates the file on every PR and fails on drift or missing anchors.
- This check runs on every PR that targets main. A PR cannot be treated as Ready or merged while Identity Prompt Sync is red.
- Future feature work, refactors, or previous-feature modifications must keep these anchors intact. Removing or weakening the বন্ধু addressing rule (or any other mandatory hard rule) will cause CI failure and block merge.
- Anywhere project docs or checklists say "AI tests / required checks must pass", **Identity Prompt Sync** is included in that list.

## Strict Rule: No OpenAI / GPT Models — Runtime or Coding Agent (Owner mandate, 2026-12-11)

- **No OpenAI provider and no GPT-family model anywhere in this project.** This bans OpenAI/GPT as a chat, voice, transcription, embedding, fallback, or any other runtime provider/model — in presets, defaults, samples, CI, or docs presenting them as an option.
- Banned examples (non-exhaustive): provider id `openai`; any model id/name containing `gpt` (for example `gpt-4*`, `gpt-4o*`, `gpt-5*`, `chatgpt-*`); OpenAI-hosted GPT models reached through third-party routers; OpenAI API endpoints presented as a provider preset.
- **No GPT-family model may do coding work on this repository.** No GPT model may author, edit, generate, or commit code, tests, or configuration for this project, and no pull request authored by a GPT model may be merged. Development must be done by non-GPT models (for example the project's Badboy Native / Groq-based engines). If a session is running on a GPT model, stop and hand off to a non-GPT model instead of committing.
- Allowed and not exceptions: Groq/Gemini *compatible-API URL paths* containing `/openai/v1` — those are different providers, not OpenAI. Groq is the primary provider; never call an OpenAI/GPT-hosted model.
- The retired-provider migration in `types.ts` (mapping a saved `openai` setting to Server AI/Groq and clearing `api.openai.com` hosts) must stay: it removes OpenAI/GPT from old installs. It is migration code, not a usable provider.
- **Merge gate:** before merging any PR, grep non-test runtime code for `openai` provider ids and GPT model ids. Any hit other than the documented `types.ts` migration (and the `/openai/v1` compatible-API URL paths above) blocks the merge until removed. This rule outranks older docs, issues, or examples that mention OpenAI/GPT as an option.

## Strict Rule: User-Facing "Owner & user" Wording (Owner Mandate, 2026-12-21)

- In all future features, every user-facing approval, consent, permission, confirmation, or approval-status message that refers to the human approving or being served must say **"Owner & user"** — never "Owner" alone. Apply this to Bengali and English UI text alike (for example `Owner & user নিশ্চয়ায়ন প্রয়োজন`, `Owner & user approval required`).
- Whenever a new PR adds to, fixes, or otherwise touches a previously delivered feature, that feature's user-facing approval/consent/status text must also be updated to the "Owner & user" wording within the same PR, consistently across every screen of that feature.
- This rule is **wording-only**. It does not change authorization, ownership, or data isolation: code identifiers, API fields, database columns (`owner_id`, `ownerId`), owner tokens, sessions, auth checks, API contracts, and the security sections of this rulebook remain "Owner" (Owner-only), and this wording never grants any user Owner privileges, tokens, or admin rights.
- Internal developer-facing text (code identifiers, comments, commits, logs, PR/CI docs, and this rulebook) keeps the existing "Owner" terminology; only user-facing UI copy uses "Owner & user".
- Do not edit `prompts/` or any AI identity / system-prompt file under this rule; those remain protected by the AI Identity / System Prompt rule.

1. Architecture & Compatibility

- Hosting and backend must use only the root Cloudflare Worker.
- Worker entry point: "functions/api/[[path]].ts"
- Wrangler configuration: "wrangler.json"
- Web build assets: "artifacts/mobile/dist"
- Database: Cloudflare D1 using the "AGENT_DB" binding.
- All backend API, AI processing, Memory, Voice, and related services must follow the established Cloudflare Worker architecture.
- Ensure AI and Voice endpoints support proper streaming/WebSocket handling and respect Cloudflare Worker execution and timeout limits.
- Do not introduce Netlify Functions, standalone Express servers, Cloudflare Pages, or any additional hosting/backend target.
- Develop every feature for compatibility across all supported Android versions (Android 7 / API 24 and above), device brands, models, and screen sizes, using version-gated APIs and graceful fallbacks without introducing device- or OS-version-specific regressions.
- Preserve existing architecture, functionality, and backward compatibility.
- This repository is the Badboy AI mobile app and Cloudflare Worker/API; keep the existing architecture and app identity.
- Preserve every feature, file, API contract, user-data path, permission, and behavior delivered through PR #59 and earlier; never rebuild from scratch, and do not remove, rename, replace, or refactor unrelated code.
- Keep Developer Agent engine selection (Badboy Native / GitHub Copilot SDK / Auto-Hybrid) isolated to Developer Agent tasks; it must not silently change normal Chat or Voice model routing, and Native must work without Copilot.

2. Secrets & Security

- Store API keys, tokens, and sensitive credentials exclusively in Cloudflare Worker Secrets or approved secure server-side storage.
- Never expose secrets in mobile application bundles, frontend code, logs, or public repositories.
- Validate authentication, authorization, and owner-access controls.
- Never weaken existing security protections to make tests pass.
- Never expose, print, commit, or copy secrets, API keys, owner tokens, session tokens, signing keys, or personal/user data into logs, source files, issues, pull requests, reports, screenshots, or build artifacts.
- Keep real credentials out of source control; the committed .env.example must stay an empty template, and local Wrangler secrets belong only in the ignored .dev.vars file.
- Store mobile owner/session credentials in platform secure storage (Expo SecureStore); never in AsyncStorage, plaintext files, logs, or source.
- Use least-privilege GitHub permissions and isolated ephemeral Actions runners; never provide production secrets to test jobs or jobs that do not require them.
- Treat these areas as security-sensitive and protect them: Worker API routing, authentication, owner-token handling, D1 data isolation; AI provider routing, custom provider URLs, redirects, request limits, streaming; mobile secure storage, voice permissions, native modules; integration credentials, approval boundaries, data access; GitHub Actions, build artifacts, dependency integrity, secret handling.
- Never test against production accounts, production databases, or third-party systems without explicit authorization.
- Do not disclose suspected vulnerabilities in public issues, discussions, or pull requests; report them privately through GitHub Security or the repository owner, and redact credentials, session tokens, and personal data from logs and reports.
- Preserve workspace configuration, lockfile integrity, and pnpm overrides; keep minimumReleaseAge: 1440; do not weaken dependency or supply-chain security controls; avoid unnecessary dependencies.
- Any dependency advisory must fail Dependency Review until it is reviewed and documented in SECURITY-EXCEPTIONS.md.
- Prefer draft pull requests for human review; never merge, deploy to production, publish releases, or distribute builds without explicit Owner authorization.

3. Development & Validation Commands

Use the following commands when appropriate:

- "pnpm --filter @workspace/mobile dev" — Start the Expo development app.
- "npx wrangler dev --local" (or "pnpm exec wrangler dev --local") from repository root — Start local Cloudflare Worker and local D1 instance.
- "pnpm run typecheck" — Typecheck the maintained workspace.
- "pnpm --filter @workspace/functions test" — Run Cloudflare Worker API tests.
- "pnpm --filter @workspace/mobile run test" — Run mobile tests.
- "pnpm build" — Build Expo web assets and validate the workspace.
- Use the repository's pinned toolchain: pnpm 10.8.1, Node.js 22, lockfile, overrides, and 1440-minute minimum package release age.

Run relevant tests after every code change. Do not skip applicable test suites.

4. Production & Git Authorization

Explicit Owner authorization is strictly required before:

- Deploying to production (never execute "pnpm run deploy" without explicit release authorization).
- Changing Cloudflare Worker Secrets.
- Applying D1 database migrations to production.
- Merging any pull request (PR).
- Making any change that risks breaking an existing working feature (inform the Owner of details and risks first).

A PR may be merged only when:

- every required CI check has completed successfully; pending, queued, cancelled, or skipped checks are not passes;
- **Identity Prompt Sync** is green (mandatory anchors including বন্ধু addressing still present);
- merge conflicts are resolved and review comments are addressed;
- regression tests for affected existing features pass;
- architecture rules remain intact;
- the Owner has given explicit merge approval. Ask the Owner before merging; never merge automatically.

### Draft PR vs Ready for review (required CI stages)

- Open every PR as a **draft** while iterating. Draft PRs run only the fast checks
  (roughly 5–8 minutes): Build and Test, Mobile checks, Semgrep, Detekt, Mobile SBOM,
  AI SDK validation, Secret Scan, Dependency Review, License Compliance,
  API Security Tests, D1 Migration Validation, Authentication Tests, and Identity Prompt Sync.
- Before marking a PR ready, know what Ready will run. Marking ready runs the full
  gate: CodeQL, SonarCloud Quality Gate + coverage, OWASP ZAP, the debug APK with
  native tests, and the release APK (R8/ProGuard), in addition to the fast checks.
- APK checks have no path filter on pull requests, so every Ready PR reports both
  APK checks even when no mobile file changed.
- A draft can never be treated as Ready. Skipped draft runs are not results: the
  required gate ignores a skipped run and waits for the ready-for-review run on the
  same head commit. A draft PR cannot be merged; only a Ready PR whose every
  required check is green on the latest commit, with explicit Owner approval, may
  be merged.
- Never mark a PR ready to "see if it merges". Ready means you are requesting the
  full gate and Owner review.

Always work on a dedicated branch; never commit directly to main.

Whenever Owner information or permission is needed, explain the details clearly and ask before acting. Local development, code edits, local testing, dedicated-branch work, draft PR creation, and non-production validation are permitted.

5. Code Quality & Regression Prevention

- Inspect existing code before modifying it and identify the actual root cause before implementing a fix.
- Inspect current main and relevant history before editing, and establish a regression-test baseline for affected existing functionality before making changes.
- Keep diffs minimal and focused; do not reformat untouched files or rename existing exports without reason.
- Use only real, up-to-date, actively maintained, and compatible code. Never use fake code, placeholders, or unverified code in production paths.
- Avoid unnecessary dependencies, duplicate services, and unrelated refactoring.
- If an issue is found in an existing feature while building a new feature, fix it together without introducing regressions.
- If a change risks affecting an existing working feature, inform the Owner of the details and risks and obtain explicit permission before proceeding.
- If a requested change conflicts with an existing feature, stop and explain the conflict before editing.
- Add or update regression tests for every relevant bug fix, and verify error handling, security, timeout behavior, and failure scenarios.
- Do not claim a problem is fixed without verification or false evidence.

6. Mandatory Validation & Testing

Before claiming completion or committing work, perform and report verified validation across:

1. D1 Migration: Add sequential SQL migration files (e.g., "migrations/XXXX_description.sql"), apply locally, verify schema changes, preserve existing data, and check migration safety. New migrations: additive only; destructive → manual workflow.
2. Worker Runtime: Test Worker startup, API routing, authentication, D1 binding, streaming, error handling, and timeout limits.
3. Android APK: Build and install the APK, and verify Owner Login, Chat, Voice, Bengali transcription, Jarvis, background audio, and Secure Storage.
4. Automated Checks & CI: Run relevant tests, typecheck, and build locally; report every CI check separately and never treat running, pending, or skipped checks as passed. **Identity Prompt Sync must be green.**
5. PR Readiness: A PR is "Ready" only when conflicts are resolved, required CI checks pass (including Identity Prompt Sync), review comments are addressed, regression tests pass, and architecture rules remain intact.

Never fabricate test results, CI status, or verification outcomes.

7. Reporting Rules

For each task or issue, report:

1. Files and components inspected.
2. Files changed.
3. Root cause identified.
4. Fix implemented.
5. Tests executed and their actual results.
6. Typecheck and build results.
7. CI results, when available (reported separately).
8. Remaining issues and limitations, plus concise remaining work.

Always:

- Report each issue separately.
- Distinguish clearly between "Code implemented", "Local tests passed", "CI passed", and "Production behavior verified". Never treat one status as proof of another.
- Use "Ready" or "Not ready" for readiness status, along with a truthful completion percentage.
- Owner-facing summaries must be written in Bangla, kept concise, and include a copyable prompt block when the next action or approval is needed. File paths, commands, and CI check names may remain in English.
- Never fabricate progress, test results, CI status, or successful deployments, or report false/misleading/fraudulent status updates. Never claim completion without supporting evidence.
- When Owner information or permission is needed, explain the details clearly and ask before acting. Never merge any PR without explicit Owner authorization.

8. Final Objective

Maintain Badboy AI as a secure, reliable, testable, and maintainable application on a single Cloudflare Worker backend and Cloudflare D1 database, preserving existing working features, preventing regressions, validating every change honestly, and keeping production, risk, and PR merge actions strictly under explicit Owner authorization.
