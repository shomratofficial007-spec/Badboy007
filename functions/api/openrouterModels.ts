// Single source of truth for the OpenRouter free-model fallback chain.
//
// Model IDs are verified against https://openrouter.ai/api/v1/models
// (last checked 2026-12-05). OpenRouter retires and renames free models
// regularly, so every ID here must be an exact live catalog entry: a stale ID
// costs one guaranteed 404 round-trip per chat request before the next
// fallback is attempted.
//
// Keep in sync with `functions/api/openrouterModels.test.ts`, which fails if
// an ID is duplicated, is not a `:free` model, or reappears in the retired list
// below.
export const OPENROUTER_FREE_ROUTER = "openrouter/free";

/** Ordered cheaper/lighter first; the router tries them in this order. */
export const OPENROUTER_FREE_MODELS = [
  "nvidia/nemotron-3.5-lightning:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "recursive/flint-v1.1:free",
  "particle-ai/particle-1:free",
] as const;

export const OPENROUTER_FALLBACK_MODELS = [
  OPENROUTER_FREE_ROUTER,
  ...OPENROUTER_FREE_MODELS,
] as const;

/**
 * IDs that were removed from the OpenRouter catalog. Kept so a regression test
 * can prove they never return to the fallback chain.
 */
export const RETIRED_OPENROUTER_MODEL_IDS = [
  "cohere/north-mini-code:free",
  "thinkingmachines/inkling:free",
  "recursive/flint-v1.0:free",
] as const;
