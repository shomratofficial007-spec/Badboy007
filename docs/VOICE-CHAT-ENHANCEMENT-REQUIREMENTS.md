# Badboy AI — Voice & Chat Enhancement

**Specification:** Final Requirements Draft v1.0  
**Scope:** 12 requirements  
**Status:** Source implementation present for the automated scope; automated verification is run per change and CI must be green on the exact PR head. Physical-device acceptance remains **PENDING**.

This document is the acceptance baseline for the voice, chat-composer, keyboard, floating-widget, permission, and responsive-layout work. A source entry or local test pass does not by itself prove real-world acoustic, keyboard, overlay, or permission behavior on a physical Android device.

## 1. Microphone Voice Input

- Tapping the microphone records the user's speech.
- Transcription must preserve the language actually spoken, including Bengali and mixed-language speech.
- The transcript appears in the chat input so the user can review and edit it.
- The user explicitly sends the edited transcript.

## 2. Chat Composer When Text Is Present

When the input contains a message, show:
- Microphone button.
- Send Message button.
- Image/File attachment button.

The controls must remain usable with multiline text and while the keyboard is open.

## 3. Chat Composer When Input Is Empty

When the input is empty, show:
- Voice Recording button.
- Image/File attachment button.
- Live Voice Conversation button.

Do not show contradictory send/record controls; derive the composer actions from the current draft state.

## 4. Live Voice Conversation

- Tapping Live Voice starts a direct, continuous voice conversation with the assistant.
- Provide a dedicated live-voice experience while keeping the user in control.
- Closing/stopping Live Voice ends the active live recording and conversation session.
- Preserve the existing Hey Badboy background wake-word capability except where the explicit floating-widget Close behavior below governs its low-power reactivation mode.

## 5. Voice Response and Automatic TTS

- Speak AI replies only while the user is actively using Voice Mode.
- Ordinary text chat does not automatically play audio unless the owner explicitly enables **Settings → Auto Speak Replies**; that opt-in also requires Voice Output to be enabled.
- Turning Voice Mode off stops automatic voice-mode TTS.
- Keep text-chat and voice-chat output policies separate; preserve manual play/stop controls if already available.

## 6. Background Noise Protection and False Voice Activation Prevention

While waiting for the user's next turn, environmental noise must not be treated as user speech or automatically submitted.

- Reject non-speech sounds such as doors closing, chair/table impacts, vehicles, and ambient noise.
- Use Voice Activity Detection (VAD), noise suppression, and Acoustic Echo Cancellation (AEC).
- Prevent the assistant's own speaker/TTS output from being captured as a new user turn.
- Reject transient/too-short sounds and low-confidence or nonsensical transcripts.
- Never auto-submit a transcript that fails the speech/confidence acceptance gate.
- Resume capture correctly when the user actually speaks.
- Preserve the existing wake-word path and do not introduce duplicate microphone capture.

A simple amplitude threshold alone is not sufficient acceptance evidence. Automated tests should cover deterministic gating behavior; real acoustic performance remains subject to physical-device testing.

## 7. Keyboard and Chat Composer Positioning

- When the Android keyboard opens, move the chat composer immediately above it.
- The input, microphone, send, and attachment controls must not be obscured.
- When the keyboard closes, return the composer to its normal bottom position.
- Support multiline input, Android Back-to-dismiss, different keyboard heights, screen sizes, and orientation changes.
- Do not break voice recording or the floating voice widget.

## 8. Wake-word Activation — Animated Voice UI and Live Transcription

When the user says “Hey Badboy”:
- Activate the voice interaction interface automatically.
- Show the Badboy AI logo with an animated voice visualizer beside it.
- Animate in response to the user's speech/listening and the assistant's speaking state.
- Show the user's live transcription beside the logo/visualizer.
- Return the animation to its listening/idle state when speech pauses.
- Preserve existing wake-word, recording, and voice-conversation behavior.

## 9. Movable Floating Voice Widget — Offline Notification and Reactivation

- “Hey Badboy” activation displays a compact floating widget, not a full-screen view and not a new app.
- The widget shows the Badboy AI logo, listening/speaking animation, and live user transcription.
- The user can continue using the current app or other apps while the widget is visible.
- The widget can be dragged to different screen positions.
- Hide and Close are distinct actions: Hide only hides the widget and does not stop the voice session.
- Close ends the active voice conversation, recording, and TTS, and places the assistant in its offline/standby state.
- After Close, show an Android notification with the message: **“Badboy AI Offline — আবার সক্রিয় করতে বলুন, ‘Hey Badboy’।”**
- Saying “Hey Badboy” from this notification/standby state reactivates the voice experience and restores the floating widget.

**Platform constraint:** For voice reactivation by wake-word to work after Close, Android must retain an explicitly permitted, low-power wake-word/foreground listening path. Close must stop the active conversation/recording/TTS, not disable the only microphone listener needed to hear the reactivation phrase. If Android permission, foreground-service, or OS policy prevents this, the app must report that limitation honestly rather than implying wake-word can work with microphone access fully stopped.

## 10. Chat History Scrolling During Voice Conversation

- The user can scroll through previous messages while speaking or while the assistant is answering.
- Scrolling must not stop the voice session.
- If the user has scrolled away from the latest message, incoming messages must not force-scroll the view to the bottom.
- Auto-scroll only when the user is already near the latest message.
- Provide a way to return to the latest message.
- Keep the floating widget active during history navigation.

## 11. Android Microphone Permission Management

- Before first microphone-dependent use, request the real Android runtime microphone permission and explain why it is needed.
- If granted, continue directly to the requested feature.
- If denied, do not start microphone-dependent functionality; provide an in-app explanation and a route to App Info/Permission Settings when appropriate.
- Do not show repeated prompts when permission is already granted.
- Handle Live Voice, recording, and wake-word permissions/lifecycle consistently.

Android controls the actual permission dialog. The app cannot force every device/version to show “Allow”, “Don't allow”, and “Always allow”; those options vary by Android version and permission type. Background microphone use additionally requires a compliant foreground-service and notification lifecycle.

## 12. Responsive Layout and Adaptive Sizing Across Phones

- The entire app UI must adapt to different Android phones, screen dimensions, pixel densities, and aspect ratios.
- Chat, composer, floating widget, buttons, settings, and typography must scale/reflow appropriately rather than appearing disproportionately large or small.
- Avoid clipped text, overlapping controls, unreachable actions, and excessive empty space.
- Respect safe areas, status/navigation bars, keyboard insets, and orientation/window-size changes.
- Use bounded responsive typography and flexible layouts; preserve user accessibility font scaling without breaking the interface.
- Validate compact and large phones, portrait/landscape, and the supported Android display/font-scale settings.

## Non-Regression Requirements

All changes must preserve existing working functionality, including:
- Owner Login and authentication/authorization.
- Chat, streaming, cancellation, and conversation history.
- Memory, Skills, Plugins, and agent workflow.
- AI Provider Manager and free-provider fallback behavior.
- Jarvis Assistant and its existing entry points.
- Background Hey Badboy wake-word and voice lifecycle.
- Voice recording, transcription, and TTS.
- Android Settings and existing navigation.
- Cloudflare Worker as the active backend architecture.

Do not remove or bypass an existing feature to implement these requirements. Prefer additive, backward-compatible changes.

## Verification and Acceptance Gate

Each of the 12 requirements must have its own traceable tests and evidence. Report results against the exact PR head SHA.

| Verification area | Required evidence |
| --- | --- |
| Unit tests | Targeted tests for each changed behavior |
| Integration tests | Voice lifecycle, permissions, composer, and widget integration |
| Android build | Successful build and verified artifact |
| Regression | Existing feature tests and non-regression matrix |
| Security | Configured security checks and permission/service review |
| CI | All required checks on the exact latest PR head SHA |
| Physical device | Actual microphone, wake-word, noise, keyboard, widget, and responsive behavior checks |

Use **PASS**, **FAIL**, **PENDING**, **SKIPPED**, or **BLOCKED** per check with these exact meanings:

- **PASS:** implementation exists and the required acceptance evidence has passed.
- **FAIL:** an executed test or acceptance check disproved the required behavior.
- **PENDING:** implementation or verification has not yet been validated, CI has not run, or physical-device testing remains outstanding.
- **BLOCKED:** a concrete required implementation or dependency is absent, preventing acceptance; never use this status solely because a physical Android device is unavailable or device testing has not run.
- **SKIPPED:** a check was deliberately not run, with its reason recorded.

Keep implementation status separate from device-validation status. A build or unit-test pass does not prove real-world acoustic behavior. Physical-device testing must be reported separately and remains **PENDING** until performed.

## Acceptance Status — 12 Requirements

Status follows the definitions above. **Automated evidence** means source-level tests/typecheck/build on the PR branch. **Overall acceptance** stays **PENDING** until the physical-device checks for that requirement are executed, even when automated evidence is green.

| # | Requirement | Automated evidence currently present | Automated status | Overall acceptance |
| --- | --- | --- | --- | --- |
| 1 | Microphone voice input and editable transcript | SpeechRecognizer selected-locale capture without a provider-list gate, service/locale fallback, recorded-audio auto-detection for other languages, transcript-quality gate, and manual-edit/manual-send tests | PASS | PENDING (Bengali/mixed-language device accuracy and all-language selection matrix) |
| 2 | Composer with text present | `composerActions` tests select attachment, microphone, and send | PASS | PENDING (device composer/keyboard matrix) |
| 3 | Empty composer | `composerActions` tests select attachment, voice recording, and live voice; contradictory send/record controls are excluded | PASS | PENDING (device composer/keyboard matrix) |
| 4 | Live Voice Conversation | Session start/stop, auto-submit, follow-up expiry, and capture-restart gating tests | PASS | PENDING (device continuous-recognition behavior) |
| 5 | Voice response and automatic TTS | Voice-mode TTS gating, selected-locale TTS with Bangla/English auto-detection, Auto Speak Replies opt-in gating, stopped-turn suppression, and Settings toggle tests | PASS | PENDING (device TTS/interruption behavior across selected languages) |
| 6 | Noise protection and false activation prevention | Deterministic VAD, transient-sound, confidence, transcript-quality, and auto-submit gate tests; AEC/NoiseSuppressor attached to the custom AudioRecord path | PASS (deterministic gates) | PENDING (actual acoustic rejection matrix) |
| 7 | Keyboard and composer positioning | Android Back-to-dismiss behavior test; KeyboardProvider/KeyboardAvoidingView/safe-area source path | PASS | PENDING (real keyboard heights, orientation, screen sizes) |
| 8 | Wake-word activation UI and live transcription | Wake-word event/status bridge tests, generation-safe lifecycle tests, voice-session suppression, serial start/stop tests, and retry-loop generation guards | PASS | PENDING (animation/live-transcript and handoff behavior on device) |
| 9 | Movable floating widget and offline reactivation | Widget permission/start/stop, hide-versus-close, standby-notification, and wake-restore tests | PASS | PENDING (overlay, drag, notification, and reactivation behavior on device) |
| 10 | Chat history scrolling during voice conversation | Near-latest scroll policy and return-to-latest tests | PASS | PENDING (scroll during live voice on device) |
| 11 | Android microphone permission management | Microphone/notification permission gating, App Info recovery, wake permission revalidation, and lifecycle-generation tests | PASS | PENDING (permission revoke/regrant and Android Settings round-trip) |
| 12 | Responsive layout and adaptive sizing | Bounded visual scale, narrow/large width, and accessibility-font-scale tests | PASS | PENDING (compact/large phone, portrait/landscape, density, font-scale matrix) |

### Physical-device validation checklist

| Device check | Status | Required evidence |
| --- | --- | --- |
| Background → foreground wake-word listener recovery | PENDING | Listener becomes `listening` again after returning from background and after Android Settings |
| Microphone permission revoke → regrant | PENDING | No capture while revoked; permission rationale/App Info path works; wake/resume succeeds after regrant |
| Bengali and mixed Bengali/English voice recognition | PENDING | Transcript preserves spoken language and remains editable before send |
| Wake-word → Voice Mode → TTS → wake-word handoff | PENDING | No overlapping microphone owners, no self-capture feedback, listener returns after the turn |
| Auto Speak Replies opt-in | PENDING | Off by default; speaks only when Auto Speak Replies + Voice Output are enabled; no overlap with Voice Mode |
| Keyboard, floating widget, orientation, and font scale | PENDING | Composer stays visible, widget remains usable, no clipping/overlap on compact and large phones |

The environment used for this branch has no `adb` connection or attached Android device, so none of the physical-device rows above can be claimed as PASS. They remain pending for owner/device validation.

## Verification Log

- **Mobile unit/integration tests:** 441 passed, 0 failed on the all-language voice change (includes provider-list softening, service/locale fallback, native-error recorded fallback, silence-watchdog classification, late-event attempt isolation, wake-resume session ownership, underscore normalization, Android 7–14 plans, non-Bangla/English server-routing, selected-locale TTS, SSE keepalive handling, direct-provider idle timeout, and synchronized native session teardown tests).
- **Worker tests:** 278 passed, 1 skipped, 0 failed (includes selected-locale reply-language prompts, response-language planner/executor/reviewer/synthesizer coverage, and legacy personality-locale coverage).
- **Mobile UI tests:** 134 passed across 34 RNTL suites, including an end-to-end check that a native dictation attempt rejected for an unsupported locale is retried through recorded-audio transcription (recorder prepared, voice session left active, no `language-not-supported` error surfaced).
- **TypeScript:** workspace library build plus mobile `tsc --noEmit`, mobile test typecheck, and Worker `tsc --noEmit` passed.
- **Lint:** ESLint passed on the changed mobile and Worker files.
- **All-language voice behavior:** a provider that omits the selected locale from `getSupportedLocales` no longer produces a preflight `language-not-supported` error; the system default and installed Google/Samsung services are attempted in order. Bangla/English keep native recognition, while other selected languages use the recorded-audio transcription path with server-side automatic language detection; if native Bangla/English recognition still ends with a locale/service error on an older device, the turn automatically retries through recorded-audio cloud transcription instead of showing `language-not-supported`. Android 14+ language detection/switching includes every installed language, not only Bangla/English. TTS now honors the selected locale for Hindi/French/Arabic and other languages while retaining Bangla/English auto-detection and the selected `bn-BD`/`bn-IN` variant.
- **Reply language:** the mobile client sends `voiceLanguage` explicitly, and both Worker chat routes default to the selected locale in pure form for every selected language. If the user explicitly asks for a different reply language, that request wins for that reply. Code, commands, URLs, file paths, API identifiers, and proper nouns may stay in their original form. Planner, tool-calling, executor, reviewer, and final-synthesizer prompts in both the local OmniRoute route and the Worker route now use the selected locale instead of hardcoded Bangla. Malformed locale values such as prompt text or newlines are rejected before they can reach a model prompt.
- **Stalled/long replies:** the Worker emits SSE keepalive comments during silent planner/executor/reviewer work, the mobile stream tolerates those comments and uses a longer fallback idle window, and the 120-second hard ceiling was raised so a healthy multi-agent run is not cut off. The single-pass `/assistant/chat` route now allows its full 90-second Worker budget instead of the 30-second agent default. A genuinely dead stream still ends with a clear timeout instead of leaving the spinner stuck indefinitely.
- **Native session teardown:** native speech listeners are detached before `stop()`/`abort()`, cancellation cannot surface a late error, and final transcripts cannot be followed by a second error event; the permission dialog and provider discovery also get realistic watchdog windows instead of the 15-second dictation watchdog.
- **Fallback durability:** the forced recorded fallback survives the native recognizer's `onDone` teardown and wake-listener re-arm, including when wake-word listening is disabled, but still refuses to restart after the user explicitly stops the session. A restored fallback session also outranks a stale wake resume so the queued listener cannot clear its active flag. The direct-provider stream now has a 45-second post-token idle timeout, so a provider that keeps the socket open after one token cannot leave the chat spinner running forever.
- **Silence and retry safety:** the 15-second dictation watchdog reports `no-speech` instead of `start_failed`, so an open microphone with no speech shows the normal no-speech message without reopening the recorder. Generic `client`, `speech_error`, `network`, `no_match`, and `unsupported` codes no longer trigger the recorded fallback; only locale/service errors and a recognizer that cannot start do. Native listeners are detached and reattached around provider fallback/restart, and every attempt carries a generation id so a late `end`/`error` from an abandoned recognizer cannot finish the next attempt.
- **Transcription language:** the recorded-audio path now forwards the selected locale, so Bangla keeps the Worker's Gemini-first quality path and other languages keep their language hint; three-letter bases such as Cantonese are left to provider auto-detection instead of being coerced to English.
- **Developer-mode safety:** the language policy defaults to the selected language for prose and explicitly permits code blocks, inline code, commands, file paths, URLs, API/technical identifiers, and proper nouns in their original form. An explicit user request to switch the reply language is honored. This prevents the language fix from breaking code answers while still preventing English prose from replacing the selected language by default.
- **Android CI:** debug and release APK jobs must be green on the exact final PR head; the PR Checks tab is the source of truth.
- **Physical device:** not run in this environment; all device rows above remain PENDING.

**Historical note:** the 370-test/typecheck/export figures recorded for merged PR #159 are not PR #160 evidence. PR #160 must be judged on its own latest head SHA.

## Current Status

Automated implementation and regression coverage are present for all 12 requirements in the PR branch. Every requirement remains **PENDING** overall because the physical-device acceptance matrix has not been executed. The wake-word lifecycle now uses one FIFO queue for all native start/stop operations, generation guards for stale effect work, a Voice Mode gate during effect restart, and a retry loop that re-checks its owning generation after every async boundary so a torn-down effect cannot reopen the microphone.

Do not mark a requirement complete from source inspection or unit tests alone. Keep the pull request open for owner review; do not merge without explicit owner approval and the physical-device evidence requested above.
