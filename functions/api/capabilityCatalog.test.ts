/**
 * Tests for the built-in capability category catalog.
 * Pure metadata — no network, no D1, no secrets.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CAPABILITY_CATEGORIES,
  CAPABILITY_CATEGORY_COUNT,
  getCapabilityCategory,
  listCapabilityCategories,
} from "./capabilityCatalog.ts";
import { runDeclarativeSkill, validateDeclarativeSpec } from "./capabilities.ts";

const EXPECTED_IDS = [
  "file_management",
  "web_information",
  "image_video_generation",
  "browser_control",
  "mini_app_development",
  "reverse_engineering",
  "pet_pack",
  "language_translation",
  "ui_design",
  "content_classification",
  "subagent",
  "session_worktree",
] as const;

describe("capabilityCatalog", () => {
  it("registers exactly 12 categories with stable ids", () => {
    assert.equal(CAPABILITY_CATEGORY_COUNT, 12);
    assert.equal(CAPABILITY_CATEGORIES.length, 12);
    assert.deepEqual(
      CAPABILITY_CATEGORIES.map((c) => c.id),
      [...EXPECTED_IDS],
    );
  });

  it("lists a deep-copied catalog so callers cannot mutate the source", () => {
    const listed = listCapabilityCategories();
    assert.equal(listed.length, 12);
    listed[0].name = "mutated";
    assert.notEqual(CAPABILITY_CATEGORIES[0].name, "mutated");
  });

  it("looks up categories by id", () => {
    assert.equal(getCapabilityCategory("browser_control")?.preferredSource, "connected");
    assert.equal(getCapabilityCategory("missing"), undefined);
  });

  it("marks high-privilege categories as approval-required and connected-only where required", () => {
    for (const category of CAPABILITY_CATEGORIES) {
      if (category.risk === "high_privilege" || category.risk === "side_effect") {
        assert.equal(category.requiresApproval, true, category.id);
      }
      if (
        category.id === "browser_control" ||
        category.id === "mini_app_development" ||
        category.id === "reverse_engineering" ||
        category.id === "session_worktree"
      ) {
        assert.deepEqual(category.allowedSources, ["connected"], category.id);
      }
    }
  });

  it("never embeds secrets, private URLs, or executable code in catalog metadata", () => {
    const blob = JSON.stringify(CAPABILITY_CATEGORIES);
    assert.equal(/api[_-]?key|secret|password|token|Bearer\s/i.test(blob), false);
    assert.equal(/https?:\/\/(?:localhost|127\.|10\.|192\.168\.)/i.test(blob), false);
    assert.equal(/\beval\s*\(|new Function\b|child_process/.test(blob), false);
  });

  it("only references whitelisted primitives in example synthesized specs", () => {
    const allowed = new Set(["guarded_http_fetch", "read_public_docs", "json_transform", "calculator", "current_datetime"]);
    for (const category of CAPABILITY_CATEGORIES) {
      const steps = category.exampleSynthesizedSpec?.steps ?? [];
      for (const step of steps) {
        assert.ok(allowed.has(step.tool), `${category.id} uses non-whitelisted tool ${step.tool}`);
      }
    }
  });

  it("runs every example synthesized spec through the real runner with a stubbed fetch", async () => {
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(String(input), "https://example.com/resource");
      assert.equal((init?.method ?? "GET").toUpperCase(), "GET");
      return new Response('{"label":"news"}', {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    for (const category of CAPABILITY_CATEGORIES) {
      const spec = category.exampleSynthesizedSpec;
      if (!spec) continue;
      validateDeclarativeSpec(spec);
      const inputs: Record<string, unknown> = {};
      for (const input of spec.inputs) {
        if (input.type === "string") {
          inputs[input.name] = input.name === "url" ? "https://example.com/resource" : "sample";
        } else if (input.type === "number") {
          inputs[input.name] = 1;
        } else {
          inputs[input.name] = true;
        }
      }
      const result = await runDeclarativeSkill(spec, inputs, { fetcher: mockFetch });
      assert.equal(result.outputs.length, spec.steps.length, category.id);
      assert.equal(result.outputs[0]?.tool, spec.steps[0]?.tool, category.id);
      assert.ok(result.outputs[0]?.output.length, category.id);
      assert.match(result.outputs[0]?.output ?? "", /news|<<<UNTRUSTED_DATA/, category.id);
    }
  });
});
