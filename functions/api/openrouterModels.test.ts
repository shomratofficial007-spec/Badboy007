import assert from "node:assert/strict";
import { test } from "node:test";
import {
  OPENROUTER_FALLBACK_MODELS,
  OPENROUTER_FREE_MODELS,
  OPENROUTER_FREE_ROUTER,
  RETIRED_OPENROUTER_MODEL_IDS,
} from "./openrouterModels.ts";

test("free router and every fallback model id is well formed", () => {
  assert.equal(OPENROUTER_FREE_ROUTER, "openrouter/free");
  assert.ok(OPENROUTER_FREE_MODELS.length > 0);
  for (const model of OPENROUTER_FREE_MODELS) {
    // OpenRouter free model IDs are `vendor/model` and end with `:free`.
    assert.match(model, /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*:free$/);
  }
});

test("fallback chain has no duplicates and starts with the free router", () => {
  assert.equal(OPENROUTER_FALLBACK_MODELS[0], OPENROUTER_FREE_ROUTER);
  assert.equal(
    new Set(OPENROUTER_FALLBACK_MODELS).size,
    OPENROUTER_FALLBACK_MODELS.length,
  );
});

test("retired catalog IDs never return to the fallback chain", () => {
  const active = new Set<string>(OPENROUTER_FALLBACK_MODELS);
  for (const retired of RETIRED_OPENROUTER_MODEL_IDS) {
    assert.ok(
      !active.has(retired),
      `${retired} was removed from the OpenRouter catalog but is listed again; replace it with a live :free model ID.`,
    );
  }
});

test("retired list documents only ids that are absent from the catalog snapshot", () => {
  // Guards the regression test itself: the retired list must not contain an ID
  // that is currently an intended fallback.
  for (const retired of RETIRED_OPENROUTER_MODEL_IDS) {
    assert.ok(!(OPENROUTER_FREE_MODELS as readonly string[]).includes(retired));
  }
});

test(
  "every fallback id still exists in the live OpenRouter catalog",
  { skip: process.env.CHECK_OPENROUTER_CATALOG !== "1" },
  async () => {
    // Opt-in network check: run with CHECK_OPENROUTER_CATALOG=1 to catch a
    // model retirement before it becomes a guaranteed 404 in production.
    const response = await fetch("https://openrouter.ai/api/v1/models");
    assert.equal(response.ok, true, `OpenRouter catalog returned HTTP ${response.status}`);
    const catalog = await response.json() as { data?: Array<{ id?: string }> };
    const liveIds = new Set((catalog.data ?? []).map((model) => model.id).filter(Boolean));
    for (const id of OPENROUTER_FALLBACK_MODELS) {
      assert.ok(liveIds.has(id), `${id} is not in the live OpenRouter catalog; replace it with a live :free model ID.`);
    }
  },
);
