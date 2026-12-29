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

test("Reverse Engineering prompt requires a separately added connected MCP and never promises execution", () => {
  const prompt = buildAutoSkillsPrompt({ developerMode: true });
  assert.match(prompt, /connected extension_rea MCP through the Capabilities screen/);
  assert.match(prompt, /reverse_engineering — Reverse Engineering .*Connected MCP only through extension_rea\/REA/);
  assert.doesNotMatch(prompt, /ENABLED/);
  assert.doesNotMatch(prompt, /\[extension_rea enabled/);
});
