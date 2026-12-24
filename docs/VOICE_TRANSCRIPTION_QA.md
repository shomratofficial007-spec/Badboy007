# Recorded-audio transcription QA matrix

## Scope and limits

This guide validates the Android app's **recorded-audio transcription** path through the Cloudflare Worker. It is separate from live dictation, wake-word detection, and text-to-speech (TTS). A passing unit test or APK build does not prove real-device speech recognition quality.

The Worker route is `POST /api/assistant/transcribe`. It accepts `audioBase64`, a supported audio `format`, and an optional `language` tag.

## Verified provider and language behavior

- Language tags are normalized to ISO-639-1: `bn-BD` becomes `bn`, and `en-US` becomes `en`.
- When the language is `bn` and `GEMINI_API_KEY` is configured, Gemini multimodal audio is attempted first, then each configured Groq Whisper key is tried in rotated order.
- For other languages, or when Gemini is absent, each configured Groq Whisper key is attempted first; Gemini is attempted afterward when `GEMINI_API_KEY` is configured.
- There is no third transcription provider. All provider attempts share one 45 s total budget; timeouts return HTTP 504 `TRANSCRIPTION_TIMEOUT`, client cancellation returns 499 `TRANSCRIPTION_CANCELLED`, and exhausted/failed attempts return HTTP 502 `TRANSCRIPTION_UPSTREAM_FAILED`.
- The separate HTTP 502-to-Gemini regression test in PR #139 exercises **chat streaming** at `/api/assistant/chat`; it is not evidence of Gemini audio-transcription fallback.

Provider credentials must remain in Cloudflare Worker secrets. Never paste API keys, owner tokens, or production credentials into test notes or issue comments.

## Device and build record

Before testing, record:

- Device model and Android version
- Installed APK version/build identifier and the APK artifact URL
- Worker version/deployment identifier used by the app
- Network type and approximate signal quality
- Test date/time and whether the microphone permission was granted
- Provider/model reported by the successful response, when present

Use a non-sensitive test account and synthetic speech. Do not record private conversations, personal identifiers, passwords, API keys, or confidential business data.

## Repeatable test matrix

Run the same clean-speech cases at least three times before introducing background noise. Use the recorded-audio path, not the browser's native live speech-recognition API.

| Case | Language tag | Test utterance | Expected behavior |
|---|---|---|---|
| BN-01 | `bn-BD` | “আজ বিকেলে আমাকে বাজারে যেতে হবে, তুমি কি সন্ধ্যা সাতটায় মনে করিয়ে দেবে?” | Bengali script; preserve the spoken words and sentence order |
| BN-02 | `bn-BD` | “আমি একটু পরে মিটিংয়ে যোগ দেব, এখনো রাস্তার মধ্যে আছি।” | Preserve colloquial wording; do not translate or summarize |
| BN-03 | `bn-BD` | “রাফি বারোটা ত্রিশ মিনিটে আসবে, তাকে দরজার কাছে অপেক্ষা করতে বলো।” | Preserve the synthetic name and spoken number wording |
| BN-04 | `bn-BD` | “আজকের order টা cancel করো না, শুধু status update দাও।” | Preserve clear English words in a Bengali-English mixed utterance |
| EN-01 | `en-US` | “Please remind me to call the support team at ten thirty tomorrow morning.” | English transcription; Bengali-specific prompt must not be attached |
| NOISE-01 | `bn-BD` | Repeat BN-01 with moderate background noise | Record exact substitutions, deletions, insertions, and whether meaning changed |
| SPEED-01 | `bn-BD` | Repeat BN-02 at normal and faster conversational speed | Record whether words are dropped, duplicated, or reordered |

The quoted utterances are QA inputs only; they must not be added as example phrases to the model prompt.

## Provider fallback and error checks

Run provider-failure scenarios only in local tests or a dedicated non-production test environment. Do not deliberately exhaust quotas or force upstream failures against production.

| Scenario | Expected observable result |
|---|---|
| Groq configured and successful | Response reports `provider: "groq"` and `model: "whisper-large-v3"` |
| Groq returns a retryable failure; Gemini configured and successful | Worker attempts Gemini and reports `provider: "gemini"` (for Bengali with Gemini configured, Gemini is attempted first) |
| All configured transcription providers fail | Worker returns HTTP 502 with `TRANSCRIPTION_UPSTREAM_FAILED`; no fabricated transcript |
| Provider attempts consume the 45 s total budget | Worker returns HTTP 504 with `TRANSCRIPTION_TIMEOUT` |
| No usable provider is configured | Worker returns a configuration/upstream error; record the exact status and code |
| Client cancels the request | Worker does not start another provider attempt after cancellation |

For each run, capture the HTTP status, response `code` (if present), `provider`, `model`, and elapsed time. Never record authorization headers or secret values.

## Result capture

Use one row per attempt. Keep the reference phrase and transcript text free of personal data.

| Case / attempt | Provider / model | HTTP status | Latency | Transcript accurate? | Word changes / notes |
|---|---|---:|---:|---|---|
| Example: BN-01 / 1 |  |  |  |  |  |

For a quantitative comparison, optionally calculate word error rate (WER):

`WER = (substitutions + deletions + insertions) / reference words × 100`

Compare normalized words and report punctuation/capitalization separately. Do not invent a pass percentage: retain the exact transcript and have the owner review any meaning-changing substitutions.

### Local WER calculator

Use the repository helper to calculate substitutions, deletions, insertions, and the WER ratio for a reference utterance and its transcript:

```sh
node --experimental-strip-types functions/qa/transcriptionWer.ts \
  "আজ বিকেলে আমাকে বাজারে যেতে হবে" \
  "আজ বিকেলে আমাকে বাজারে যেতে হবে"
```

The JSON output's `wordErrorRate` is a ratio; multiply it by 100 for a percentage. It is `null` when the reference contains no words, because a percentage cannot be defined with a zero-word denominator. Punctuation and repeated whitespace are normalized, while Bengali combining marks, letters, and numerals are retained. Each input is limited to 2,000 normalized words to bound alignment memory.

The regression suite covers Bengali punctuation, Bengali-English code-switching, substitutions, deletions, insertions, empty references, and the input bound. Run it with:

```sh
pnpm --filter @workspace/functions test
```

## Sign-off criteria

- Bengali speech remains in Bengali script and is not translated or summarized.
- Spoken word order, question phrasing, repetitions, and clear Bengali-English code-switching are preserved.
- English input is not forced through the Bengali-specific prompt.
- Provider/model and error outcomes match the Worker response contract.
- No test reports a pass unless the exact APK and Worker versions were exercised on a physical device.
- CI results, emulator results, and physical-device results are recorded separately.
