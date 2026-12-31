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
import { INTERNAL_SKILLS } from "./internalSkills/registry.ts";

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

/** Sources `resolveCapability` truly supports (synthesized has no registration path). */
const RESOLVER_SUPPORTED_SOURCES = ["internal", "connected", "adapter"] as const;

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
    assert.equal(getCapabilityCategory("browser_control")?.preferredSource, "internal");
    assert.equal(getCapabilityCategory("missing"), undefined);
  });

  it("prefers internal for every category and only advertises resolver-supported sources", () => {
    for (const category of CAPABILITY_CATEGORIES) {
      assert.equal(category.preferredSource, "internal", category.id);
      assert.equal(category.allowedSources.includes(category.preferredSource), true, category.id);
      assert.deepEqual(category.allowedSources, [...RESOLVER_SUPPORTED_SOURCES], category.id);
      // The Devil issue: never advertise a synthesized source that cannot be registered.
      assert.equal((category.allowedSources as string[]).includes("synthesized"), false, category.id);
      assert.equal((category.preferredSource as string) === "synthesized", false, category.id);
      assert.equal("exampleSynthesizedSpec" in category, false, category.id);
    }
  });

  it("catalog ids, names and risk/approval flags match the internal skill registry", () => {
    assert.deepEqual(
      INTERNAL_SKILLS.map((skill) => skill.id),
      CAPABILITY_CATEGORIES.map((category) => category.id),
    );
    for (const category of CAPABILITY_CATEGORIES) {
      const skill = INTERNAL_SKILLS.find((entry) => entry.id === category.id);
      assert.ok(skill, `missing internal skill for ${category.id}`);
      assert.equal(skill.name, category.name, category.id);
      assert.equal(skill.nameBn, category.nameBn, category.id);
      assert.equal(skill.risk, category.risk, category.id);
      assert.equal(skill.requiresApproval, category.requiresApproval, category.id);
    }
  });

  it("marks high-privilege and side-effect categories as approval-required", () => {
    for (const category of CAPABILITY_CATEGORIES) {
      if (category.risk === "high_privilege" || category.risk === "side_effect") {
        assert.equal(category.requiresApproval, true, category.id);
      }
      if (category.risk === "read_only") {
        assert.equal(category.requiresApproval, false, category.id);
      }
    }
  });

  it("never embeds secrets, private URLs, or executable code in catalog metadata", () => {
    const blob = JSON.stringify(CAPABILITY_CATEGORIES);
    assert.equal(/api[_-]?key|secret|password|token|Bearer\s/i.test(blob), false);
    assert.equal(/https?:\/\/(?:localhost|127\.|10\.|192\.168\.)/i.test(blob), false);
    assert.equal(/\beval\s*\(|new Function\b|child_process/.test(blob), false);
  });
});
