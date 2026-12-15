## Summary

<!-- What changed and why? Keep this short. -->

## CI stages (Draft → Ready → Merge)

- **Draft PR:** fast checks only. CodeQL, SonarCloud, OWASP ZAP, and Android APK
  builds are **deferred** until the PR is marked ready for review.
- **Ready for review:** marking ready runs CodeQL, SonarCloud coverage + Quality
  Gate, OWASP ZAP, the debug APK + native tests **and** the release APK
  (R8/ProGuard), plus every required gate.
- **APK checks always run on Ready PRs**, even for docs/backend-only changes, so
  the check list never silently shrinks. Legacy `PR 102 Backend Validation` stays
  removed; `Build and Test` already covers backend tests and typecheck.
- **Merge to main:** the release APK is built again for production.
- Merging stays blocked until every required check on the latest commit is green.

## Scope and preservation

- [ ] One PR = one scope; unrelated phases, refactors, and fixes are not mixed.
- [ ] I read `CONTRIBUTING.md` and followed the five Strict Rules.
- [ ] No OpenAI provider or GPT model is used anywhere in this change, and no GPT model authored this change (Owner rule, 2026-12-11).
- [ ] Existing working features are preserved.
- [ ] If this change can affect an existing feature, I informed the Owner of the
      risks and received explicit permission before proceeding.
- [ ] Any existing bug found while building this feature is fixed here without
      introducing a regression.
- [ ] I read `docs/FEATURE-KNOWLEDGE.md` before starting, and **updated it
      (matching section + Update Log row) in this PR** if this change adds,
      changes, or removes a feature — so the next agent auto-learns it.

## Tests

- [ ] Logic tests added/updated (`*.test.ts`, `node:test`).
- [ ] RNTL tests added/updated (`__tests__/**/*.rntl.test.tsx`).
- [ ] Regression test added for every bug fix.
- [ ] Worker/API tests added/updated (if applicable).
- [ ] D1 migration test added/updated (if applicable).
- [ ] New components/screens added to `collectCoverageFrom` in
      `artifacts/mobile/jest.config.js` (if applicable).
- [ ] Loading, empty, error, permission, and offline states covered (if applicable).

## Local verification

- [ ] `pnpm --filter @workspace/mobile run test`
- [ ] `pnpm --filter @workspace/mobile run test:ui:coverage`
- [ ] `pnpm --filter @workspace/mobile run typecheck`
- [ ] `pnpm --filter @workspace/mobile run typecheck:test`
- [ ] `pnpm --filter @workspace/mobile run build`
- [ ] `pnpm --filter @workspace/functions test` (if Worker/API changed)
- [ ] `pnpm run typecheck` (if workspace/Worker changed)
- [ ] `pnpm test:vitest` (if workspace/Worker changed)

## CI

- [ ] Every required CI check passed.
- [ ] No pending, queued, cancelled, or skipped check is counted as a pass.
- [ ] Flaky checks were rerun and the real result is reported.

## Device and runtime

- [ ] Android device/emulator QA completed for device-facing changes.
- [ ] Owner Login, Chat, Voice, Bengali transcription, Jarvis, background audio,
      and Secure Storage verified when affected.
- [ ] Maestro/manual flow and tested Android version/device are listed below.

Tested device/Android version:

## Security and dependencies

- [ ] No secret, token, personal data, or production credential is included.
- [ ] No new dependency without review.
- [ ] Mobile SBOM passes (if dependencies changed). Dependency Review and
      License Compliance are **not running** as of 2026-12-13 —
      `required-validation.yml` was deleted in PR #205. See
      `docs/CI-CHECK-PLAN.md` §3.1 before treating a dependency change as reviewed.
- [ ] No security control was weakened to make a test pass.

## Owner report

- [ ] Owner-facing summary is in Bangla and concise.
- [ ] A copyable prompt is included when the next action or approval is needed.
- [ ] Readiness is stated as Ready/Not ready with a truthful completion percentage.
- [ ] Files changed, tests run, typecheck/build, CI, and remaining issues are reported separately.

## Merge gate

- [ ] All required CI checks are green.
- [ ] Conflicts are resolved and review comments are addressed.
- [ ] Regression tests pass and architecture rules remain intact.
- [ ] **Owner has given explicit merge approval.**

> Do not merge automatically. Ask the Owner before merging.
