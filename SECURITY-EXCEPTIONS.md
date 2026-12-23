# Security exception register

## Active: domutils 3.2.2 — 6 GitHub advisories (see workflow allowlist for exact IDs)

- Status: **active exception, documented 2026-12-23.** Not introduced by this PR; `pnpm audit` on the existing lockfile reports it.
- Advisories: high/moderate, vulnerable range `<=4.0.2`. Patched in `domutils >=4.1.0`.
- Dependency path: `react-native-svg@15.15.4 → css-select@5.2.2 → domutils@3.2.2` (see `pnpm-lock.yaml`). The app does not feed remote or user-supplied HTML/XML documents to this copy; `react-native-svg` is a transitive Expo UI dependency, not app logic that parses untrusted markup.
- Review conclusion: keep the locked version until `react-native-svg` ships a `css-select` release that consumes `domutils >=4.1.0` (or a compatible upgrade path). `domutils 4.1.x` requires `domhandler 6`, `dom-serializer 3` and `domelementtype 3` while `css-select 5.x` is built against `domhandler 5`/`domutils 3`; forcing that major chain under `react-native-svg 15` without upstream compatibility proof risks runtime breakage. Any other `domutils` advisory still fails Dependency Review.
- Removal condition: delete this entry and the workflow allowlist entry as soon as the lockfile no longer resolves `domutils <=4.0.2`.

## Active: plist <5.0.1 — GHSA-rwwr-mcmf-whxp

- Status: **active exception, documented 2026-12-22.** Not introduced by this docs PR; `pnpm audit` on the existing lockfile reports it.
- Advisory: high, vulnerable range `<5.0.1`. Patched in `plist >= 5.0.1`.
- Dependency path: transitive Expo / React Native config tooling in `pnpm-lock.yaml` (not a direct Badboy dependency, not shipped as app source). Forcing `plist` 5.x under older Expo consumers without an upstream-compatible release risks breaking config/prebuild.
- Review conclusion: keep the locked version until the parent package consumes `plist >= 5.0.1`. Any other `plist` advisory still fails Dependency Review.
- Removal condition: delete this entry and the workflow allowlist entry as soon as the lockfile no longer resolves `plist < 5.0.1`.

## Active: parse5 >=7.0.0 <8.1.1 — GHSA-wp8c-jm64-5g84

- Status: **active exception, documented 2026-12-22.** Not introduced by this docs PR; `pnpm audit` on the existing lockfile reports it.
- Advisory: high, vulnerable range `>=7.0.0 <8.1.1`. Patched in `parse5 >= 8.1.1`.
- Dependency path: transitive HTML parser used by test/tooling packages in `pnpm-lock.yaml`. The app does not parse untrusted HTML with this copy. Forcing `parse5` 8.x under consumers pinned to 7.x without upstream compatibility proof risks breaking those tools.
- Review conclusion: keep the locked version until the parent package consumes `parse5 >= 8.1.1`. Any other `parse5` advisory still fails Dependency Review.
- Removal condition: delete this entry and the workflow allowlist entry as soon as the lockfile no longer resolves a vulnerable `parse5`.


## Active: tar 6.2.1 — 25 GitHub advisories (see workflow allowlist for exact IDs)

- Status: **active exception, documented 2026-12-11. Enforcement gap as of 2026-12-13: the allowlist lived in `.github/workflows/required-validation.yml`, which was deleted in PR #205, and no workflow currently runs Dependency Review. Until it is restored (step 2 of `docs/CI-CHECK-PLAN.md`), this exception is documented but unenforced — do not treat it as an active gate.**
- Dependency path: `nodejs-mobile-react-native → nodejs-mobile-gyp@0.4.0 → make-fetch-happen@13.0.1 → cacache@18.0.4 → tar@6.2.1` (see `pnpm-lock.yaml`). This is **build-time tooling only**: it fetches/extracts Node-gyp resources on developer/CI machines during the native build. It is not shipped in the APK — the APK carries `libnode.so` plus the app JS bundle, and `badboy-terminal.js` uses Node builtins only.
- Severity: critical/high/moderate advisories with vulnerable ranges up to `<8.0.2`. A fix requires a `cacache`/`nodejs-mobile-gyp` release that consumes `tar >= 8.0.2` (or a `nodejs-mobile-react-native` upgrade carrying one); forcing `tar` 8.x under `cacache` 18.x without upstream compatibility proof risks breaking native builds.
- Review conclusion: keep the locked version until upstream ships the compatible upgrade; re-check on every dependency update. Any other advisory — including future `tar` advisories beyond the allowlisted IDs — still fails Dependency Review.
- Removal condition: delete this entry (and the workflow allowlist) as soon as the lockfile no longer resolves `tar < 8.0.2` for build tooling.

## Active: css-what 6.2.2 — GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff

- Status: **active exception, documented 2026-12-10. Enforcement gap as of 2026-12-13: no workflow currently runs Dependency Review, so these three advisories are documented but unenforced — see `docs/CI-CHECK-PLAN.md` §3.1.**
- Dependency path: `react-native-svg → css-select@5.2.2 → css-what@6.2.2` (see `pnpm-lock.yaml`). `css-what` parses CSS selectors internally; the app does not feed remote or user-supplied selector strings to it.
- Severity: moderate, vulnerable ranges `<8.1.0`. A fix requires an upstream `css-select` release that consumes `css-what >= 8.1.0` (or a `react-native-svg` upgrade carrying one); forcing `css-what` 8.x under `css-select` 5.x without upstream compatibility proof risks runtime breakage.
- Review conclusion: keep the locked versions until upstream ships the compatible upgrade; re-check on every dependency update. Any other advisory — including future `css-what` advisories beyond the three IDs above — still fails Dependency Review.
- Removal condition: delete this entry (and the workflow allowlist) as soon as the lockfile no longer resolves `css-what < 8.1.0`.

## Resolved: vite 7.3.7 — GHSA-p4f5-76q4-ffq7

- Status: **fixed 2026-12-16; no exception needed**
- Advisory: critical, affects `vite >=7.0.0 <7.3.8`; patched in `vite@7.3.8`.
- Dependency path: build/test tooling — catalog `vite` used by `artifacts/mockup-sandbox` (along with its `@tailwindcss/vite` / `@vitejs/plugin-react` peers), plus the root `vitest` toolchain (peer/dependency resolution). Not shipped in the APK or Worker bundle.
- Fix: catalog specifier bumped to `^7.3.8` (workspace importers keep `specifier: 'catalog:'` in the lockfile) and a scoped `vitest>vite: "^7.3.8"` override added to `package.json` and `pnpm-workspace.yaml` so the transitive `vitest` resolution cannot stay on 7.3.7; `pnpm-lock.yaml` resolves every `vite` entry to 7.3.8.
- Verification: `pnpm audit --json` reports only the 25 allowlisted `tar` advisories and 3 allowlisted `css-what` advisories; the `vite` advisory is gone.

## Historical: GHSA-gcqx-w48m-w2h4 — deepmerge 4.3.1

- Status: **withdrawn; allowlist removed from Dependency Review**
- Dependency path: Expo configuration tooling (expo → @expo/config → deepmerge); build-time tooling, not shipped as a Badboy runtime dependency.
- The GitHub Advisory Database withdrew this advisory on 2026-11-16: https://github.com/advisories/GHSA-gcqx-w48m-w2h4
- `pnpm audit` now reports zero advisories, so the narrow deepmerge allowlist was removed from `.github/workflows/required-validation.yml` (that file has since been deleted in PR #205).
- Any future advisory, including a re-listed deepmerge advisory, must fail Dependency Review until it is reviewed and documented here.
