# Reply provider routing (chat and voice)

This note records how the Worker chooses the model that writes a normal chat or
voice reply, and why the ordering differs between ordinary chat and tool modes.

## Ordinary chat and voice turns

Both typed chat and voice replies from the mobile app go through
`POST /api/assistant/agent` with `mode: "single"`. That path now tries answer
providers in this order:

| Order | Provider | Endpoint | Notes |
| --- | --- | --- | --- |
| 1 | Groq | `https://api.groq.com/openai/v1/chat/completions` | Fastest first token. Default model `qwen/qwen3.8-27b`, overridable with `GROQ_MODEL`. Connect deadline 4 s. |
| 2 | Gemini | `streamGenerateContent?alt=sse` | Only when `GEMINI_API_KEY` exists. Default model `gemini-3.5-flash-lite`, overridable with `GEMINI_MODEL`. Connect deadline 8 s, and the same reply-length cap as the other providers (`maxOutputTokens`). |
| 3 | OpenRouter | `/chat/completions` | Latency-ranked free models (`openrouter/free` and `:free` ids only). Unchanged from before. |

Rules:

- A provider is only a candidate when its server-side key is configured, so a
  single-provider deployment behaves exactly as before.
- The first candidate that returns a usable stream wins. A retryable status
  (`400`, `404`, `408`, `429`, `500`, `502`, `503`, `504`), a missing first token
  within 5 s, a malformed stream, a provider connect deadline (Groq 4 s,
  Gemini/OpenRouter 8 s), or a network failure moves to the next candidate.
- A user-selected provider in Settings (`provider` in the request body) is used
  alone and keeps its previous behaviour; the server chain is not entered.
- If only Groq and/or Gemini are configured (no `OPENROUTER_API_KEY`), ordinary
  chat still works. Previously the whole route returned `503 AI_NOT_CONFIGURED`.
- Failures still surface as a bounded SSE error; provider keys are never sent to
  another provider's host.

## Tool, multi-agent, and Developer Mode turns

`mode: "tools"` and `mode: "multi"` keep the existing OpenRouter free-model
chain. Their planner/executor/reviewer prompts and tool-call payloads are
provider-specific, so mixing Groq/Gemini into that flow would change tool-calling
behaviour. Those modes still require `OPENROUTER_API_KEY` and return
`503 AI_NOT_CONFIGURED` when it is absent.

## Developer Agent analysis (`Badboy Native`)

`POST /api/developer/analyze` always enters through the Badboy Native Engine
(the Worker controller). The personal owner token (`BADBOY_OWNER_TOKEN`) is
verified before any provider is contacted. A dedicated Badboy-native provider
key can later be tried inside the Native Engine first without changing this
boundary; until then, Badboy's own configured keys are tried in this order:

| Order | Provider | Notes |
| --- | --- | --- |
| 1 | Groq | First fallback when `GROQ_API_KEY` exists. Default model `qwen/qwen3.8-27b`, overridable with `GROQ_MODEL`. |
| 2 | Gemini | Used when Groq is missing, rate-limited, or unreachable. Only when `GEMINI_API_KEY` exists. |
| 3 | OpenRouter | Final free-model fallback when `OPENROUTER_API_KEY` exists. |

A retryable status or network failure moves to the next configured adapter.
Non-retryable provider errors are returned without switching. The chosen
provider is reported in `X-Badboy-Provider` (`groq`, `gemini`, or `openrouter`).

## Legacy `/api/assistant/chat`

The single-pass route used for the personality suggestion keeps its own chain
(OpenRouter → Gemini → Groq). It is intentionally unchanged here so this change
stays limited to the route the app uses for real replies.

## Secrets

`OPENROUTER_API_KEY`, `GEMINI_API_KEY`, and `GROQ_API_KEY` stay in Cloudflare
Worker secrets. No provider key is logged, returned to the client, or forwarded
to a different provider's origin.
