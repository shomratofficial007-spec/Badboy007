# Security exception register

## Active: css-what 6.2.2 — GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff

- Status: **active exception, documented 2026-12-10; Dependency Review allowlists only these three advisories for this package.**
- Dependency path: `react-native-svg → css-select@5.2.2 → css-what@6.2.2` (see `pnpm-lock.yaml`). `css-what` parses CSS selectors internally; the app does not feed remote or user-supplied selector strings to it.
- Severity: moderate, vulnerable ranges `<8.1.0`. A fix requires an upstream `css-select` release that consumes `css-what >= 8.1.0` (or a `react-native-svg` upgrade carrying one); forcing `css-what` 8.x under `css-select` 5.x without upstream compatibility proof risks runtime breakage.
- Review conclusion: keep the locked versions until upstream ships the compatible upgrade; re-check on every dependency update. Any other advisory — including future `css-what` advisories beyond the three IDs above — still fails Dependency Review.
- Removal condition: delete this entry (and the workflow allowlist) as soon as the lockfile no longer resolves `css-what < 8.1.0`.

## Historical: GHSA-gcqx-w48m-w2h4 — deepmerge 4.3.1

- Status: **withdrawn; allowlist removed from Dependency Review**
- Dependency path: Expo configuration tooling (expo → @expo/config → deepmerge); build-time tooling, not shipped as a Badboy runtime dependency.
- The GitHub Advisory Database withdrew this advisory on 2026-11-16: https://github.com/advisories/GHSA-gcqx-w48m-w2h4
- `pnpm audit` now reports zero advisories, so the narrow deepmerge allowlist was removed from `.github/workflows/required-validation.yml`.
- Any future advisory, including a re-listed deepmerge advisory, must fail Dependency Review until it is reviewed and documented here.
