# Reply provider routing (chat and voice)

This note records how the Worker chooses the model that writes a normal chat or
voice reply, and how tool/multi-agent turns use the server-managed Groq chain.

## Ordinary chat and voice turns

Both typed chat and voice replies from the mobile app go through
`POST /api/assistant/agent` with `mode: "single"`. That path tries answer
providers in this order:

| Order | Provider | Endpoint | Notes |
| --- | --- | --- | --- |
| 1 | Groq | `https://api.groq.com/openai/v1/chat/completions` | Fastest first token. Default model `qwen/qwen3.8-27b`, overridable with `GROQ_MODEL`. Connect deadline 4 s. |
| 2 | Gemini | `streamGenerateContent?alt=sse` | Only when `GEMINI_API_KEY` exists. Default model `gemini-3.5-flash-lite`, overridable with `GEMINI_MODEL`. Connect deadline 8 s, and the same reply-length cap as the other providers (`maxOutputTokens`). |

Rules:

- A provider is only a candidate when its server-side key is configured, so a
  single-provider deployment behaves exactly as before.
- The first candidate that returns a usable stream wins. A retryable status
  (`400`, `404`, `408`, `429`, `500`, `502`, `503`, `504`), a missing first token
  within 5 s, a malformed stream, a provider connect deadline (Groq 4 s,
  Gemini 8 s), or a network failure moves to the next candidate.
- A user-selected provider in Settings (`provider` in the request body) is used
  alone and keeps its previous behaviour; the server chain is not entered.
- If only Groq and/or Gemini are configured, ordinary chat still works.
- Failures still surface as a bounded SSE error; provider keys are never sent to
  another provider's host.

## Tool, multi-agent, and Developer Mode turns

`mode: "tools"` and `mode: "multi"` use the server-managed Groq key and Groq
completions endpoint for planner, executor and reviewer stages (`completeText`
sends the Groq URL, `Authorization: Bearer <server Groq key>`, model
`qwen/qwen3.8-27b` and `max_completion_tokens`). Final answer streaming uses the
ordinary Groq → Gemini candidate list. These modes require a configured Groq
key and return `503 AI_NOT_CONFIGURED` otherwise.

A user-selected personal provider (`provider` in the request body plus its
`X-Provider-Key`) runs every stage on that provider's endpoint/model instead of
the server-managed Groq chain. Developer Mode requests with `engine: "native"`
route every model call to the Badboy Native Engine only and read no provider
key.

## Legacy `/api/assistant/chat`

The single-pass route used for the personality suggestion keeps its own
Groq-only path (`fetchChatWithProviderFallbacks`): the three server Groq keys
(`GROQ_API_KEY`, `GROQ_API_KEY_2`, `GROQ_API_KEY_3`) are tried in rotated order,
switching keys only before any response bytes reach the client. It returns
`503 AI_NOT_CONFIGURED` when no Groq key is configured.

## Secrets

`GROQ_API_KEY`, `GROQ_API_KEY_2`, `GROQ_API_KEY_3`, `GEMINI_API_KEY` and
`GROQ_MODEL` / `GEMINI_MODEL` stay in Cloudflare Worker secrets or variables. No
provider key is logged, returned to the client, or forwarded to a different
provider's origin.
