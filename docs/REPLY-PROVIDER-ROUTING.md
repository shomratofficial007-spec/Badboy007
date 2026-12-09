# Reply provider routing (chat and voice)

This note records how the Worker chooses the model that writes a normal chat or
voice reply, and why the ordering differs between ordinary chat and tool modes.

## Ordinary chat and voice turns

Typed chat and voice replies from the mobile app use the authenticated Worker
agent route. The mobile BYOK auto-chain tries Gemini, then OpenRouter. The
server-side single-pass route may include Groq only when `GROQ_MODEL` is
explicitly configured; no default Groq model is selected.

| Order | Provider | Endpoint | Notes |
| --- | --- | --- | --- |
| Optional server candidate | Groq | `https://api.groq.com/openai/v1/chat/completions` | Used only when `GROQ_MODEL` is explicitly configured. Its model slot has no default or substitute. |
| 1 | Gemini | `streamGenerateContent?alt=sse` | Only when `GEMINI_API_KEY` exists. Mobile BYOK default model `gemini-2.5-flash`; server-side default model `gemini-3.5-flash-lite`, overridable with `GEMINI_MODEL`. |
| 2 | OpenRouter | `/chat/completions` | Latency-ranked free models (`openrouter/free` and `:free` ids only). Unchanged. |

Rules:

- Groq is a server-side candidate only when both `GROQ_API_KEY` and an explicit
  `GROQ_MODEL` are configured. The mobile auto-chain does not preselect a Groq model.
- Gemini and OpenRouter are skipped when their keys are not saved.
- The first candidate that returns a usable stream wins. A retryable status
  (`400`, `404`, `408`, `429`, `500`, `502`, `503`, `504`), a missing first token within the configured per-provider deadline, a malformed
  stream, a provider connect deadline (Groq 4 s when explicitly configured;
  Gemini/OpenRouter 8 s server-side), or a network failure moves to the next candidate.
- A user-selected provider in Settings (`provider` in the request body) is used
  alone and keeps its previous behaviour; the server chain is not entered.
- Groq remains available through explicit provider selection and explicit
  server-side model configuration. No GPT or Qwen replacement is selected
  automatically for the removed Groq model slots.
- Failures still surface as a bounded SSE error; provider keys are never sent to
  another provider's host.

## Tool, multi-agent, and Developer Mode turns

`mode: "tools"` and `mode: "multi"` keep the existing OpenRouter free-model
chain. Their planner/executor/reviewer prompts and tool-call payloads are
provider-specific, so mixing Groq/Gemini into that flow would change tool-calling
behaviour. Those modes still require `OPENROUTER_API_KEY` and return
`503 AI_NOT_CONFIGURED` when it is absent.

## Legacy `/api/assistant/chat`

The single-pass route used for the personality suggestion keeps its own chain
(OpenRouter → Gemini → Groq only when `GROQ_MODEL` is explicitly configured). It is intentionally unchanged here so this change
stays limited to the route the app uses for real replies.

## Secrets

`OPENROUTER_API_KEY`, `GEMINI_API_KEY`, and `GROQ_API_KEY` stay in Cloudflare
Worker secrets. No provider key is logged, returned to the client, or forwarded
to a different provider's origin.
