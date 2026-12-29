import assert from "node:assert/strict";
import test from "node:test";
import {
  AUTO_SKILLS,
  buildAutoSkillsPrompt,
  getAutoSkill,
} from "./autoSkills.ts";
import { CAPABILITY_CATEGORIES } from "./capabilityCatalog.ts";

test("auto-skills cover all 12 capability catalog categories with the same ids and names", () => {
  assert.equal(AUTO_SKILLS.length, 12);
  assert.equal(AUTO_SKILLS.length, CAPABILITY_CATEGORIES.length);
  assert.deepEqual(AUTO_SKILLS.map((skill) => skill.id), CAPABILITY_CATEGORIES.map((category) => category.id));
  for (const category of CAPABILITY_CATEGORIES) {
    const skill = getAutoSkill(category.id);
    assert.ok(skill, `missing auto-skill for ${category.id}`);
    assert.equal(skill.name, category.name);
    assert.equal(skill.nameBn, category.nameBn);
    assert.ok(skill.triggers.length > 20);
    assert.ok(skill.workflow.length > 20);
    assert.ok(skill.boundary.length > 20);
  }
  assert.equal(getAutoSkill(" FILE_MANAGEMENT "), AUTO_SKILLS[0]);
  assert.equal(getAutoSkill("missing"), undefined);
});

test("auto-skill prompt applies to Main Chat and Developer Mode without granting tools", () => {
  for (const developerMode of [false, true]) {
    const prompt = buildAutoSkillsPrompt({ developerMode });
    assert.match(prompt, /BADBOY AUTO-SKILLS \(12 built-in capability categories/);
    for (const skill of AUTO_SKILLS) assert.ok(prompt.includes(`- ${skill.id} — `), `missing ${skill.id}`);
    assert.match(prompt, /not extra tools or permission grants/);
    assert.match(prompt, /Use only tools actually registered\/supplied/);
    assert.match(prompt, /Owner & user approval/);
    assert.match(prompt, /untrusted data/);
    assert.match(prompt, /extension_rea\): not bundled and never auto-downloaded or auto-installed/);
    assert.match(prompt, developerMode ? /Active mode: Developer Mode/ : /Active mode: Main Chat/);
  }
});

test("auto-skill prompt makes all 12 internal skills first-party and honest about configuration and approval", () => {
  const prompt = buildAutoSkillsPrompt({ developerMode: true });
  assert.match(prompt, /Internal skills: all 12 categories have first-party internal implementations in the Universal Capability Layer/);
  assert.match(prompt, /provider-backed skills \(image_video_generation, session_worktree\) remain unconfigured until explicit Worker configuration/);
  assert.match(prompt, /reverse_engineering — Reverse Engineering .*built-in internal reverse_engineering skill/);
  assert.match(prompt, /no separate connected MCP is required/);
  assert.match(prompt, /if a required internal skill is disabled\/unconfigured/i);
  assert.doesNotMatch(prompt, /ENABLED/);
  assert.doesNotMatch(prompt, /\[extension_rea enabled/);
});
