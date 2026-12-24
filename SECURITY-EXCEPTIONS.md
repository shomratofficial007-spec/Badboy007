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

- Status: **active exception, documented 2026-12-11; enforced by `.github/workflows/required-checks.yml`.**
- Dependency path: `nodejs-mobile-react-native → nodejs-mobile-gyp@0.4.0 → make-fetch-happen@13.0.1 → cacache@18.0.4 → tar@6.2.1` (see `pnpm-lock.yaml`). This is **build-time tooling only**: it fetches/extracts Node-gyp resources on developer/CI machines during the native build. It is not shipped in the APK — the APK carries `libnode.so` plus the app JS bundle, and `badboy-terminal.js` uses Node builtins only.
- Severity: critical/high/moderate advisories with vulnerable ranges up to `<8.0.2`. A fix requires a `cacache`/`nodejs-mobile-gyp` release that consumes `tar >= 8.0.2` (or a `nodejs-mobile-react-native` upgrade carrying one); forcing `tar` 8.x under `cacache` 18.x without upstream compatibility proof risks breaking native builds.
- Review conclusion: keep the locked version until upstream ships the compatible upgrade; re-check on every dependency update. Any other advisory — including future `tar` advisories beyond the allowlisted IDs — still fails Dependency Review.
- Removal condition: delete this entry (and the workflow allowlist) as soon as the lockfile no longer resolves `tar < 8.0.2` for build tooling.

## Active: css-what 6.2.2 — GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff

- Status: **active exception, documented 2026-12-10; enforced by `.github/workflows/required-checks.yml`.**
- Dependency path: `react-native-svg → css-select@5.2.2 → css-what@6.2.2` (see `pnpm-lock.yaml`). `css-what` parses CSS selectors internally; the app does not feed remote or user-supplied selector strings to it.
- Severity: moderate, vulnerable ranges `<8.1.0`. A fix requires an upstream `css-select` release that consumes `css-what >= 8.1.0` (or a `react-native-svg` upgrade carrying one); forcing `css-what` 8.x under `css-select` 5.x without upstream compatibility proof risks runtime breakage.
- Review conclusion: keep the locked versions until upstream ships the compatible upgrade; re-check on every dependency update. Any other advisory — including future `css-what` advisories beyond the three IDs above — still fails Dependency Review.
- Removal condition: delete this entry (and the workflow allowlist) as soon as the lockfile no longer resolves `css-what < 8.1.0`.

## Resolved: vite 7.3.7 — GHSA-p4f5-76q4-ffq7

- Status: **fixed 2026-12-16; no exception needed**
- Advisory: critical, affects `vite >=7.0.0 <7.3.8`; patched in `vite@7.3.8`.
- Dependency path: build/test tooling — catalog `vite` used by `artifacts/mockup-sandbox` (along with its `@tailwindcss/vite` / `@vitejs/plugin-react` peers), plus the root `vitest` toolchain (peer/dependency resolution). Not shipped in the APK or Worker bundle.
- Fix: catalog specifier bumped to `^7.3.8` (workspace importers keep `specifier: 'catalog:'` in the lockfile) and a scoped `vitest>vite: "^7.3.8"` override added to `package.json` and `pnpm-workspace.yaml` so the transitive `vitest` resolution cannot stay on 7.3.7; `pnpm-lock.yaml` resolves every `vite` entry to 7.3.8.
- Verification: `pnpm audit --json` reports only the documented `tar`, `css-what`, `plist`, and `parse5` advisories; the `vite` advisory is gone.

## Active: plist 3.1.1 — GHSA-rwwr-mcmf-whxp

- Status: **reviewed and documented 2026-12-22; exact advisory is allowlisted in `.github/workflows/required-checks.yml`.**
- Advisory: high severity uncontrolled recursion in the binary property-list parser; fixed in `plist@5.0.1`.
- Dependency path: `expo → @expo/config-plugins@57.0.10 → xcode@3.0.1 → simple-plist@1.3.1 → plist@3.1.1` (see `pnpm-lock.yaml`). This is Expo build/configuration tooling, not a mobile or Worker runtime dependency.
- Exposure review: the vulnerable parser is reachable only when local/CI build tooling parses a binary plist. The application does not pass user or network input to it; CI audit/build jobs receive no production credentials. The input-controlled DoS risk is limited to repository build inputs and CI availability.
- Review conclusion: do not force `plist@5` under `simple-plist@1` without upstream compatibility evidence; the major-version change could break Expo/Xcode project parsing. Keep this exact advisory blocked from neither review nor visibility: only this GHSA is allowlisted, and all other `plist` advisories fail.
- Removal condition: remove the exception and allowlist entry when Expo's locked `simple-plist`/`xcode` dependency path resolves `plist >=5.0.1`, then verify Expo prebuild and Android builds.

## Active: parse5 7.3.0 — GHSA-wp8c-jm64-5g84

- Status: **reviewed and documented 2026-12-22; exact advisory is allowlisted in `.github/workflows/required-checks.yml`.**
- Advisory: high severity uncaught exception from malformed low-surrogate pairs; fixed in `parse5@8.1.1`.
- Dependency path: `vitest → jsdom@20.0.3 → parse5@7.3.0` (see `pnpm-lock.yaml`). This is a development/test-only dependency, not shipped in the mobile app or Worker.
- Exposure review: the parser is exercised only by local/CI test DOM handling; production app and Worker do not parse user/network HTML through `parse5`. The affected input is repository-controlled test input, and CI jobs have no production credentials.
- Review conclusion: upgrading `jsdom`/its test harness or forcing a major `parse5` version is outside this focused fix; retain the exact advisory as a documented exception and keep every other `parse5` advisory blocking.
- Removal condition: remove this exception and allowlist entry when the locked `jsdom` path resolves `parse5 >=8.1.1`, then rerun the mobile tests.

## Historical: GHSA-gcqx-w48m-w2h4 — deepmerge 4.3.1

- Status: **withdrawn; allowlist removed from Dependency Review**
- Dependency path: Expo configuration tooling (expo → @expo/config → deepmerge); build-time tooling, not shipped as a Badboy runtime dependency.
- The GitHub Advisory Database withdrew this advisory on 2026-11-16: https://github.com/advisories/GHSA-gcqx-w48m-w2h4
- `pnpm audit` now reports zero advisories, so the narrow deepmerge allowlist was removed from `.github/workflows/required-validation.yml` (that file has since been deleted in PR #205).
- Any future advisory, including a re-listed deepmerge advisory, must fail Dependency Review until it is reviewed and documented here.
