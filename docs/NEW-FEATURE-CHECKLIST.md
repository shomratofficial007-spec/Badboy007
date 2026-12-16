# New Feature Checklist (Definition of Done)

This checklist is mandatory for every new feature, bug fix, refactor, dependency
change, API change, and D1 migration in Badboy AI. It implements the Owner's
Strict Rules and the canonical rulebook in [`CONTRIBUTING.md`](../CONTRIBUTING.md).

> If a change can affect an existing working feature, stop and ask the Owner for
> explicit permission before proceeding. Never break an existing feature to make
> a new one easier to build.

## 0. Know the existing features first (mandatory, Owner mandate 2026-12-14)

Before writing any code, read [`FEATURE-KNOWLEDGE.md`](FEATURE-KNOWLEDGE.md)
end to end — it inventories every existing feature (chat chain, Groq key
pool, voice input/output, wake word, floating bubble, memory, integrations,
CI, and known pitfalls). Never re-build or guess at a feature that is listed
there. Any PR that adds, changes, or removes a feature **must update
`FEATURE-KNOWLEDGE.md` and its Update Log in the same PR** (PR template
checkbox). This is how the next agent automatically knows the new feature.

## 1. Strict Rules (non-negotiable)

1. **Never Break Existing Features.** Previously working features must keep
   working. If a change risks affecting any existing feature, inform the Owner of
   the details and risks and obtain explicit permission before proceeding.
2. **Fix Existing Issues.** If an existing feature has a bug that you discover
   while building a new feature, fix it in the same change without introducing
   regressions.
3. **Real & Verified Code Only.** Use real, up-to-date, actively maintained, and
   compatible code. Never ship fake code, placeholders, or unverified code in
   production paths. Run every relevant test and verify the result before
   committing. Never report false or misleading success.
4. **Android Compatibility.** Every feature must work reliably across all
   supported Android versions (Android 7 / API 24 and above), device brands,
   models, and screen sizes. Build new features to support the full supported
   Android range from the start: use version-gated APIs with graceful fallbacks
   instead of limiting a feature to newer releases, and do not introduce
   device-specific or Android-version-specific regressions.
5. **Single Source of Project Rules.** `CONTRIBUTING.md` is the canonical
   rulebook. `AGENTS.md`, `CLAUDE.md`, and `replit.md` are synchronized mirrors;
   if a mirror conflicts with `CONTRIBUTING.md`, `CONTRIBUTING.md` wins.
6. **No OpenAI / GPT Models.** No OpenAI provider and no GPT-family model may
   be used anywhere in this project (runtime, fallback, transcription, CI, or
   docs presenting them as an option), and no GPT model may author, edit, or
   commit code for this repository. See the canonical rule in
   `CONTRIBUTING.md` ("Strict Rule: No OpenAI / GPT Models"). Grep non-test
   runtime code before merge; any provider/model hit other than the
   documented `types.ts` migration blocks the merge.

## 2. Before You Start

- [ ] Write the acceptance criteria and the exact user-visible behavior.
- [ ] Identify every affected screen, component, hook, API route, D1 table,
      permission, and existing test.
- [ ] Establish a regression baseline: run the relevant existing tests on the
      current branch before editing.
- [ ] If the change can affect an existing feature, describe the risk to the
      Owner and get explicit permission before editing.
- [ ] Keep one PR to one scope. Do not mix unrelated phases, refactors, or fixes.
- [ ] Confirm the change does not introduce secrets, production data, or
      unverified dependencies.

## 3. Test Matrix

| Change type | Minimum required tests | Commands |
| --- | --- | --- |
| Pure logic / `lib/` | New or updated `*.test.ts` using `node:test` | `pnpm --filter @workspace/mobile run test` |
| UI component / screen | New or updated `__tests__/**/*.rntl.test.tsx` using Jest + RNTL | `pnpm --filter @workspace/mobile run test:ui:coverage` |
| Mobile app overall | Typecheck, test typecheck, production build | `pnpm --filter @workspace/mobile run typecheck`, `typecheck:test`, `build` |
| Chat / voice / device control | Existing chat and voice tests plus real-device QA | RNTL suites + Android APK + manual flow |
| Worker / API | Endpoint tests including success, error, auth, validation, and timeout | `pnpm --filter @workspace/functions test` |
| D1 schema or data | Sequential migration, local apply, data-preservation check | Local D1 apply. The `D1 Migration Validation` CI check is **not running** as of 2026-12-13 — see `docs/CI-CHECK-PLAN.md` §2.1 |
| Native / Android feature | Debug APK build, install, and real-device QA | Android APK CI + owner device check |
| Dependency change | Lockfile update, advisory review, license and SBOM checks | `pnpm install --frozen-lockfile` + Mobile SBOM CI. Dependency Review and License Compliance are **not running** as of 2026-12-13 — see `docs/CI-CHECK-PLAN.md` §2.1 |
| Docs-only | Markdown links and affected command references | No code tests required, but CI must still pass |

### Test conventions

- Logic tests use `node:test` and live in `*.test.ts` files.
- UI tests use Jest + React Native Testing Library and must be named
  `__tests__/**/*.rntl.test.tsx`. Do not put RNTL tests in the `node:test` glob.
- Every bug fix needs a regression test that fails before the fix.
- New components and screens must be added to `collectCoverageFrom` in
  `artifacts/mobile/jest.config.js` so the coverage gate actually covers them.
- Test loading, empty, error, permission-denied, and offline states for new UI.
- Test API validation, unauthorized access, upstream failure, and timeout paths
  for new Worker routes.

### Coverage gate

`npm run test:ui:coverage` enforces:

| Metric | Aggregate minimum | Per-file minimum for `components/**` |
| --- | --- | --- |
| Statements | 65% | 65% |
| Branches | 60% | 60% |
| Functions | 40% | 40% |
| Lines | 65% | 65% |

Do not lower these thresholds to make a PR pass. Add focused tests instead.

## 4. Required CI Gates

All of these must complete successfully before a PR is Ready. Pending, queued,
cancelled, or skipped checks are not passes.

### Draft PR rules (fast feedback)

- Open the PR as **draft** while iterating. Draft PRs run only the fast checks so
  feedback arrives in roughly 5–8 minutes.
- Draft PRs run: Build and Test, Mobile checks, Semgrep, Detekt, Mobile SBOM,
  and AI SDK validation.
- Six checks this document previously listed as draft checks — **Secret Scan,
  Dependency Review, License Compliance, API Security Tests, D1 Migration
  Validation, and Authentication Tests** — stopped running when
  `required-validation.yml` was deleted in PR #205 (2026-12-13). They are
  **not** running today. Restoring them is step 2 of `docs/CI-CHECK-PLAN.md`;
  until that lands, never claim any of them passed.
- These are **deferred, not cancelled**, until the PR is marked
  **Ready for review**: CodeQL, SonarCloud coverage + Quality Gate, OWASP ZAP,
  Debug APK + native tests, and the Release APK (R8/ProGuard).
- APK checks have **no path filter** on pull requests: every Ready PR reports
  both APK checks even when no mobile file changed. Only main pushes keep the
  mobile path filter.
- The legacy `PR 102 Backend Validation` workflow and its
  `Backend tests and typecheck` check stay removed. `Build and Test` already runs
  the backend tests and typecheck, so nothing is lost.
- Marking the PR ready is the developer's responsibility. The `main` branch gate
  stays blocked until every deferred check passes on the latest commit.
- Never mark a PR ready to "see if it merges". Ready means you are asking for the
  full gate, including the release build.

- **Build and test:** Mobile checks, Build and Test, SonarCloud Code Analysis,
  SonarCloud Coverage Analysis.
- **Security:** Semgrep Security Scan, CodeQL (actions, JavaScript/TypeScript,
  Java/Kotlin), Mobile SBOM.
- **Backend and data:** none currently running — see `docs/CI-CHECK-PLAN.md` §3.1.
- **Android:** Validate and build Android debug APK, Prebuild Expo Android and
  assemble release APK.
- **Other required checks:** Detekt Kotlin Analysis, OWASP ZAP Baseline, AI SDK validation.

**Not running as of 2026-12-13:** Secret Scan, Dependency Review, License
Compliance, API Security Tests, D1 Migration Validation, Authentication Tests,
Coverage Validation, Upstream Workflows. All were lost with
`required-validation.yml` in PR #205 or were superseded. Restoring them is step 2
of `docs/CI-CHECK-PLAN.md`. Do not report any of them as passing.

If a check is flaky, rerun it and report the real result. Never describe a
pending or skipped check as passed.

## 5. Definition of Done

A feature is Done only when all of the following are true:

- [ ] Acceptance criteria are implemented and manually checked.
- [ ] Existing features are preserved; no regression is observed.
- [ ] Logic, UI, API, and regression tests are added or updated.
- [ ] All required local commands pass.
- [ ] The UI coverage gate passes.
- [ ] Typecheck and production build pass.
- [ ] Every required CI check is green.
- [ ] Android device/emulator QA is complete for device-facing changes.
- [ ] New Android behavior is compatible with all supported Android versions
      (Android 7 / API 24+) using version-gated APIs and graceful fallbacks,
      with no regression on older releases.
- [ ] Security, secret, dependency, and license checks are clean.
- [ ] Documentation is updated.
- [ ] The Owner report is ready and truthful.

No checklist can guarantee 100% behavior on every Android device, network, and
backend condition. "100% Done" means every known path above is verified and no
known regression remains.

## 6. Owner Report Format

Every PR or handoff must report these items separately:

1. Files and components inspected.
2. Files changed.
3. Root cause or feature design.
4. Fix or feature implemented.
5. Tests executed and their actual results.
6. Typecheck and build results.
7. CI results, reported separately.
8. Remaining issues and limitations.
9. Ready/Not ready with a truthful completion percentage.

Owner-facing summaries must be **Bangla, concise, and include a copyable prompt
block** when the next action or approval is needed. File paths, commands, and CI
check names may remain in English.

## 7. Merge Gate

A PR may be merged only when:

- every required CI check has completed successfully;
- there are no pending, queued, cancelled, or skipped checks presented as passes;
- merge conflicts are resolved and review comments are addressed;
- regression tests for affected existing features pass;
- the architecture rules in `CONTRIBUTING.md` remain intact;
- the Owner has given explicit merge approval.

Never merge automatically. Ask the Owner before merging.

## 8. References

- [`CONTRIBUTING.md`](../CONTRIBUTING.md) — canonical rulebook.
- [`docs/DRAFT-UI-TESTABILITY-CHAT.md`](./DRAFT-UI-TESTABILITY-CHAT.md) — chat
  test foundation and RNTL structure.
- [`docs/UI-TESTABILITY-SCREENS.md`](./UI-TESTABILITY-SCREENS.md) — screen
  splitting and component coverage.
- [`docs/E2E-MAESTRO.md`](./E2E-MAESTRO.md) — opt-in device E2E flows.
