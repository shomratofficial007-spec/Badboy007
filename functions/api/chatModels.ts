// Single source of truth for the Groq chat fallback chain.
//
// Replaces functions/api/openrouterModels.ts after OpenRouter was removed from
// the deployment (no OPENROUTER_API_KEY was ever configured, so the OpenRouter
// branch was dead code that still gated tool / multi-agent modes).
//
// Groq is now the primary and only server-side chat provider. Keep every ID
// here an exact live Groq catalog entry: a stale ID costs one guaranteed 404
// round-trip per chat request before the next fallback is attempted.
//
// To add a fallback, append the exact Groq model ID below. The chain is
// de-duplicated by buildFinalAnswerCandidates(), so repeats are harmless.
export const GROQ_CHAT_ROUTER = "qwen/qwen3.8-27b";

/** Ordered cheaper/lighter first; the router tries them in this order. */
export const GROQ_CHAT_FALLBACK_MODELS = [
  "qwen/qwen3.8-27b",
] as const;

export const GROQ_CHAT_FALLBACK_CHAIN = [
  GROQ_CHAT_ROUTER,
  ...GROQ_CHAT_FALLBACK_MODELS,
] as const;

/**
 * IDs that were removed from the catalog. Kept so a regression test can prove
 * they never return to the fallback chain.
 */
export const RETIRED_CHAT_MODEL_IDS = [
  "openrouter/free",
  "nvidia/nemotron-3.5-lightning:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "recursive/flint-v1.1:free",
  "particle-ai/particle-1:free",
] as const;
