import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CAPABILITY_CATEGORIES,
  CAPABILITY_CATEGORY_COUNT,
  getCapabilityCategory,
  listCapabilityCategories,
} from "./capabilityCatalog.ts";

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
    assert.deepEqual(CAPABILITY_CATEGORIES.map((c) => c.id), [...EXPECTED_IDS]);
  });

  it("deep-copies on list", () => {
    const listed = listCapabilityCategories();
    listed[0].name = "mutated";
    assert.notEqual(CAPABILITY_CATEGORIES[0].name, "mutated");
  });

  it("looks up by id", () => {
    assert.equal(getCapabilityCategory("browser_control")?.preferredSource, "connected");
    assert.equal(getCapabilityCategory("missing"), undefined);
  });

  it("approval and connected-only rules", () => {
    for (const category of CAPABILITY_CATEGORIES) {
      if (category.risk === "high_privilege" || category.risk === "side_effect") {
        assert.equal(category.requiresApproval, true, category.id);
      }
      if (["browser_control", "mini_app_development", "reverse_engineering", "session_worktree"].includes(category.id)) {
        assert.deepEqual(category.allowedSources, ["connected"], category.id);
      }
    }
  });

  it("no secrets or private URLs in metadata", () => {
    const blob = JSON.stringify(CAPABILITY_CATEGORIES);
    assert.equal(/api[_-]?key|secret|password|token|Bearer\s/i.test(blob), false);
    assert.equal(/https?:\/\/(?:localhost|127\.|10\.|192\.168\.)/i.test(blob), false);
    assert.equal(/\beval\s*\(|new Function\b|child_process/.test(blob), false);
  });

  it("example specs use only PRIMITIVE_TOOLS", () => {
    const allowed = new Set(["guarded_http_fetch", "read_public_docs", "json_transform", "calculator", "current_datetime"]);
    for (const category of CAPABILITY_CATEGORIES) {
      for (const step of category.exampleSynthesizedSpec?.steps ?? []) {
        assert.ok(allowed.has(step.tool), `${category.id}: ${step.tool}`);
      }
    }
  });
});
