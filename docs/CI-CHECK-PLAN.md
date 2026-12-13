# Badboy AI — CI Check Plan (2026-12-13)

Owner-facing plan for which GitHub Actions checks this repository should keep,
restore, remove, and add. Written from a full audit of the repository on
2026-12-13: every workflow file, every check name reported on recent pull
requests, the branch-protection state of `main`, and a local validation run.

Nothing in this document is aspirational. Every row below was observed either in
`.github/workflows/`, in `gh pr checks` output, or in a local command run. Where
a check is claimed missing, it is missing because its workflow file is absent
from `main`.

---

## 1. Scope

**In scope:** which CI checks exist, which should exist, and in which stage
(draft / ready / main) they should run.

**Out of scope (separate work, needs its own Owner decision):**

- pnpm version bump and lockfile changes.
- Branch-protection / required-check enablement (a repository setting, not a file).
- Behaviour changes to `auto-enforce-groq.yml`.

Those three are recorded in §5 as open gaps so they are not forgotten, but this
document does not implement them.

---

## 2. Current inventory

21 workflow files exist on `main`:

| Workflow file | Workflow name | Jobs |
| --- | --- | --- |
| `ai-sdk-validation.yml` | AI SDK validation | `validate` |
| `android-apk.yml` | Android APK (automatic + manual) | `android-debug-apk` |
| `android-apk-free.yml` | Build Android APK (Free GitHub Runner) | `build-apk`, `publish-release` |
| `auto-enforce-groq.yml` | Auto-Enforce Groq & Qwen | `enforce-groq` |
| `check-production-d1-status.yml` | Verify Production D1 Schema | `verify` |
| `ci.yml` | Build and Test | `verify` |
| `cloudflare-pr-preview.yml` | Cloudflare PR Preview Deploy | `preview` |
| `codeql.yml` | CodeQL Advanced | `analyze` |
| `deploy-cloudflare.yml` | Deploy to Cloudflare Workers | `build-and-deploy` |
| `detekt.yml` | Detekt Kotlin Analysis | `detekt` |
| `ethicalcheck.yml` | OWASP ZAP Baseline | `zap-baseline` |
| `initialize-production-d1-migration-tracking.yml` | Initialize Production D1 Migration Tracking | `initialize` |
| `migrate-production-d1.yml` | Apply Production D1 Migrations | `migrate` |
| `mobile-checks.yml` | Mobile checks | `mobile-tests-and-typecheck` |
| `nowsecure-mobile-sbom.yml` | Mobile SBOM | `mobile-sbom` |
| `pr_agent.yml` | PR Agent with Gemini | `pr_agent_job` |
| `refresh-pnpm-lockfile.yml` | Refresh pnpm lockfile | `refresh-lockfile` |
| `semgrep.yml` | Semgrep Security Scan | `semgrep` |
| `sonar.yml` | SonarCloud Analysis | `sonarcloud` |
| `sonarcloud.yml` | SonarCloud Coverage Analysis | `scan` |
| `test-wrangler-4-162-d1-readonly.yml` | Test Wrangler 4.162.0 D1 Read-only | `verify` |

### 2.1 What was deleted

`required-validation.yml` (440 lines) was deleted from `main` in PR #205
(commit `b0da0139`), and its references were stripped from
`functions/vitest/select-latest-workflow-run.test.ts` in PR #206.

It carried these jobs, and **none of them exist in any surviving workflow**:

- `dependency-review`
- `secret-scan`
- `license-compliance`
- `api-security-tests`
- `d1-migration-validation`
- `authentication-tests`
- `upstream-workflows`
- `coverage-validation`
- plus duplicates of `build-and-test`, `mobile-tests`, `sonarcloud-analysis`,
  `sbom`, and `ai-sdk-validation` that surviving workflows already cover.

Because no branch-protection required-check list exists (§4.1), these checks
disappeared silently: `main` stayed green and no merge was blocked.

### 2.2 Check names reported on pull requests

Observed across recent PRs: `Analyze (actions)`, `Analyze (java-kotlin)`,
`Analyze (javascript-typescript)`, `CodeQL`, `Deploy Badboy PR test preview`,
`Detekt Kotlin Analysis`, `Generate mobile dependency SBOM`, `Install,
typecheck, build, and test`, `Mobile checks`, `Mobile SBOM`, `OWASP ZAP Baseline`,
`Prebuild Expo Android and assemble release APK`, `Publish release APK
(Owner-triggered)`, `Run PR Agent`, `Semgrep OSS`, `Semgrep Security Scan`,
`SonarCloud Code Analysis`, `Test, coverage, and SonarCloud`, `Validate and build
Android debug APK`, `Workers Builds: badboy-vs-versel-ai`, `detekt`,
`mobile-tests-and-typecheck`, `validate`.

Checks that used to appear (PR #203 and earlier) and no longer do:
`Secret Scan`, `Dependency Review`, `License Compliance`, `API Security Tests`,
`Authentication Tests`, `D1 Migration Validation`, `Upstream Workflows`,
`Coverage Validation`.

---

## 3. Recommended check matrix

### 3.1 Draft stage — fast feedback, target ≤ 8 minutes

| Check | Workflow | Status | Decision |
| --- | --- | --- | --- |
| `Install, typecheck, build, and test` | `ci.yml` | present | **KEEP** |
| `Mobile checks` | `mobile-checks.yml` | present | **KEEP** |
| `Semgrep Security Scan` | `semgrep.yml` | present | **KEEP** |
| `Detekt Kotlin Analysis` | `detekt.yml` | present | **KEEP** |
| `Mobile SBOM` | `nowsecure-mobile-sbom.yml` | present | **KEEP** |
| `AI SDK validation` | `ai-sdk-validation.yml` | present but duplicated | **KEEP, fix** — see §3.4 |
| `Secret Scan` | deleted | **MISSING** | **RESTORE** |
| `Dependency Review` | deleted | **MISSING** | **RESTORE — highest priority** |
| `License Compliance` | deleted | **MISSING** | **RESTORE** |
| `API Security Tests` | deleted | **MISSING** | **RESTORE** |
| `Authentication Tests` | deleted | **MISSING** | **RESTORE** |
| `D1 Migration Validation` | deleted | **MISSING** | **RESTORE** |

Why `Dependency Review` first: `SECURITY-EXCEPTIONS.md` documents two active
advisory exceptions (`tar@6.2.1`, `css-what@6.2.2`) whose whole enforcement
mechanism was the allowlist inside the deleted workflow. With the workflow gone,
a new dependency advisory no longer fails anything. The rulebook line
"Any dependency advisory must fail Dependency Review until it is reviewed" is
currently unenforceable.

### 3.2 Ready-for-review stage — full gate, target ≤ 25 minutes

| Check | Workflow | Decision |
| --- | --- | --- |
| `CodeQL` + `Analyze (actions)` / `(javascript-typescript)` / `(java-kotlin)` | `codeql.yml` | **KEEP** |
| `SonarCloud Code Analysis` | SonarCloud app | **KEEP** |
| `Test, coverage, and SonarCloud` | `sonarcloud.yml` | **KEEP** |
| `OWASP ZAP Baseline` | `ethicalcheck.yml` | **KEEP** |
| `Validate and build Android debug APK` | `android-apk.yml` | **KEEP** |
| `Prebuild Expo Android and assemble release APK` | `android-apk-free.yml` | **KEEP** |
| `Deploy Badboy PR test preview` | `cloudflare-pr-preview.yml` | **KEEP** |
| `Run PR Agent` | `pr_agent.yml` | **KEEP** — advisory only, `continue-on-error: true` |
| `Workers Builds: badboy-vs-versel-ai` | Cloudflare app | **KEEP** |

`Run PR Agent` must stay advisory. It is a Gemini review bot with
`continue-on-error: true`; a Gemini 503 must never turn a PR red.

### 3.3 main push / manual only

| Check | Workflow | Decision |
| --- | --- | --- |
| `Deploy to Cloudflare Workers` | `deploy-cloudflare.yml` | **KEEP** |
| `SonarCloud Coverage Analysis` (push) | `sonarcloud.yml` | **KEEP** |
| `Verify Production D1 Schema` | `check-production-d1-status.yml` | **KEEP** — `workflow_dispatch` only |
| `Apply Production D1 Migrations` | `migrate-production-d1.yml` | **KEEP** — `workflow_dispatch` only, requires explicit confirmation input |
| `Initialize Production D1 Migration Tracking` | `initialize-production-d1-migration-tracking.yml` | **KEEP** — path-filtered to itself |
| `Auto-Replace Forbidden AI Providers` | `auto-enforce-groq.yml` | **KEEP pending Owner decision** — see §5.3 |

### 3.4 Remove or fix

| Workflow | Problem | Decision |
| --- | --- | --- |
| `sonar.yml` | Duplicates `sonarcloud.yml` on every push to `main`, and uses `SonarSource/sonarcloud-github-action@master` — an unpinned mutable tag | **REMOVE** |
| `test-wrangler-4-162-d1-readonly.yml` | `paths:` filter matches only itself, so it can never run except when edited. Dead one-off debug workflow | **REMOVE** |
| `refresh-pnpm-lockfile.yml` | `push.branches` lists three stale feature branches; never triggers on `main` | **REMOVE or retarget to `main`** |
| `ai-sdk-validation.yml` | No path filter, so it runs on every PR and re-runs `pnpm run build`, which `ci.yml` already runs. Also triggers on two stale branches | **KEEP the check name, make it light** — drop the duplicate `pnpm run build`, drop stale branches |
| `android-apk.yml` + `android-apk-free.yml` | Both build an APK on every PR with no path filter; 12–21 minutes each | **CONSOLIDATE into one** — debug APK on draft/ready, release APK on ready only |
| `actions/checkout@v4` (3 usages), `actions/upload-artifact@v4` (3 usages) | Repo standard is `@v7` elsewhere | **ALIGN to `@v7`** |
| `SonarSource/sonarcloud-github-action@master` | Mutable tag | **PIN to a commit SHA** |

### 3.5 New gates to add

| New check | What it catches | Why it is needed |
| --- | --- | --- |
| `openai-gpt-ban` | Any `openai` provider id or `gpt-*` model id in non-test runtime code | The rulebook declares this a merge gate, but no workflow enforces it. Today it is a manual grep |
| `build-artifact-hygiene` | Working tree becomes dirty after `pnpm run typecheck` | `functions/tsconfig.json` is `composite` without `outDir`/`emitDeclarationOnly`, so `tsc --build` writes ~107 `.js`/`.d.ts` files into `functions/`. CI only passes because `ci.yml` runs lint **before** build |
| `workflow-action-pin` | Any `uses:` on a mutable tag (`@master`, `@main`, floating major) | `sonarcloud-github-action@master` would be caught by this today |
| `pnpm-config-sync` | Drift between `package.json#pnpm` and `pnpm-workspace.yaml` | pnpm 11+ silently ignores `package.json#pnpm`; the `expo-speech-recognition` patch and 12 security overrides live only there |

---

## 4. Gaps that block this plan from taking effect

### 4.1 `main` has no required status checks

Observed via the repository API on 2026-12-13:

- `required_pull_request_reviews.required_approving_review_count` = `0`
- `require_code_owner_reviews` = `false`
- `required_status_checks` — **absent**
- the `main` ruleset reports `enforcement: "disabled"`

Consequence, already observed: PR #207 and PR #209 were merged while
`Prebuild Expo Android and assemble release APK` was **failing**, and PR #203 was
merged with four failing checks. The rulebook requirement "every required CI
check has completed successfully" is not enforced by anything.

Restoring checks (§3.1) has no effect on merging until this is enabled, because
nothing is required. Conversely, enabling it before the restored checks exist
would block every PR. **Order matters: restore first, enable second.**

This is a repository setting, not a file, so it must be applied by the Owner.

### 4.2 `minimumReleaseAge: 1440` is not enforced anywhere

The setting was added in pnpm **10.16.0**. This repository pins
`packageManager: pnpm@10.8.1`, and all 12 workflows that set up pnpm hardcode
`version: 10.8.1`. The value in `pnpm-workspace.yaml` is therefore inert in CI
and locally. The documented supply-chain delay does not currently delay
anything.

Fixing it means bumping the pin to a 10.x ≥ 10.16. That changes the lockfile
and 12 workflow files, so it is out of scope here and needs explicit Owner
approval.

### 4.3 `auto-enforce-groq.yml` commits without CI

It runs with `contents: write`, rewrites files with `sed -i`, then
`git add . && git commit && git push` using `[skip ci]`. Two consequences:
source can change with no review and no check, and `git add .` stages unrelated
files. Today it produces no false positives (the four patterns it matches have
no hits in non-test runtime code), so this is a latent risk rather than an
active defect. Changing it is an Owner decision.

---

## 5. Validation evidence

Run on the audit host (Android/arm64) on 2026-12-13, against `main` at
`6dfc280e`:

| Command | Result |
| --- | --- |
| `pnpm run typecheck` | **PASS** — `tsc --build` plus per-project `--noEmit` all clean |
| `pnpm -r --filter ./functions test` | **PASS** — 324 tests, 323 pass, 0 fail, 1 skipped |
| `pnpm run lint` | **FAIL** — 20 errors, all in generated `.js`/`.d.ts` under `functions/` produced by the preceding typecheck (§3.5, `build-artifact-hygiene`). Not reproducible on a clean checkout |
| `pnpm run test:vitest` | **FAIL** — `Cannot find module @rollup/rollup-android-arm64`, because `pnpm-workspace.yaml` excludes android-arm64 optional binaries (§5.4) |
| CI on `main` | All workflows green: Build and Test, CodeQL, SonarCloud, OWASP ZAP, Detekt, Semgrep, Mobile SBOM, Deploy to Cloudflare Workers |

### 5.1 Open SonarCloud issues (7)

| Severity | Rule | Location |
| --- | --- | --- |
| BLOCKER | `typescript:S2187` "Add some tests to this file or delete it" | `scripts/chat-provider-coverage.test.ts` |
| MAJOR ×6 | `typescript:S8786` super-linear regex | `artifacts/mobile/lib/assistant/apiDomain.ts:25`, `localOmniRouteCore.ts:82`, `providerSettingsCore.ts:16`, `youtube.ts:73`, `functions/api/agenticAssistant.ts:1087`, `providerProxy.ts:99` |

Honest note on the six: four of them are the trailing-slash pattern
`/\/+$/` and one is the IPv4 pattern `/^\d{1,3}(?:\.\d{1,3}){3}$/`. These are
low real-world backtracking risk. Verify each before changing it rather than
editing six files to silence a scanner.

### 5.2 Stale pnpm overrides

`pnpm install` reports `3 overrides matched no dependency: @esbuild-kit/esm-loader,
proxy-addr, qs`. Dead configuration in `pnpm-workspace.yaml`.

### 5.3 Documentation that is now wrong

These files still describe the deleted checks as running:

- `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `replit.md` — lines 103–104
  (protected rulebook files; Owner permission required, draft PR only)
- `docs/NEW-FEATURE-CHECKLIST.md` — §3 test matrix and §4 required gates
- `.github/pull_request_template.md` — "Dependency Review, License Compliance, and SBOM pass"
- `SECURITY-EXCEPTIONS.md` — points at `.github/workflows/required-validation.yml`, which no longer exists

### 5.4 Android host cannot run the test suite

`pnpm-workspace.yaml` excludes android-arm64 optional binaries for `rollup`,
`esbuild`, `lightningcss`, and `@tailwindcss/oxide`. On an Android/arm64 host
`process.platform` is `android`, so `vitest` cannot start. The Owner therefore
cannot run this repository's own test suite on their own device. Fixing it
requires removing four override lines and regenerating the lockfile, which is
blocked by §4.2.

---

## 6. Sequencing

Each step is its own draft PR → ready for review → Owner merge. Nothing merges
without explicit Owner approval.

| Step | Change | Risk |
| --- | --- | --- |
| 1 | This document, plus correcting the stale check lists in `docs/NEW-FEATURE-CHECKLIST.md`, `.github/pull_request_template.md`, `SECURITY-EXCEPTIONS.md` | Low — documentation only |
| 2 | Recreate the six deleted checks as a new workflow, written against today's repository setup rather than restoring the deleted file | Medium — new CI surface |
| 3 | Remove `sonar.yml`, `test-wrangler-4-162-d1-readonly.yml`; retarget or remove `refresh-pnpm-lockfile.yml` | Low |
| 4 | Make `ai-sdk-validation.yml` light instead of duplicating `ci.yml` | Low |
| 5 | Add the four new gates in §3.5 | Low |
| 6 | Pin `sonarcloud-github-action` to a SHA; align `actions/checkout` and `actions/upload-artifact` to `@v7` | Low |
| 7 | Consolidate the two Android APK workflows | Medium — build pipeline |
| 8 | Correct the rulebook files (`CONTRIBUTING.md` and its mirrors) | **Draft PR only, explicit Owner permission** |
| 9 | Enable required status checks on `main` | **Owner, repository setting — apply only after step 2 is green** |
| 10 | pnpm bump to ≥ 10.16, then the android-arm64 overrides and stale overrides | **Owner approval — changes the lockfile** |

---

## 7. Definition of done for this plan

- Every check in §3.1 runs and passes on a draft PR.
- Every check in §3.2 runs and passes on a ready-for-review PR.
- No workflow in §3.4 remains.
- Every check in §3.5 exists and fails when it should.
- §5.3 documentation matches reality.
- §4.1 required checks are enabled, and a deliberately failing PR cannot merge.
