import assert from "node:assert/strict";
import test from "node:test";
import {
  AUTO_SKILLS,
  buildAutoSkillsPrompt,
  getAutoSkill,
  isReaExtensionActive,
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
    const prompt = buildAutoSkillsPrompt({ developerMode, reaExtensionEnabled: false });
    assert.match(prompt, /BADBOY AUTO-SKILLS \(12 built-in capability categories/);
    for (const skill of AUTO_SKILLS) assert.ok(prompt.includes(`- ${skill.id} — `), `missing ${skill.id}`);
    assert.match(prompt, /not extra tools or permission grants/);
    assert.match(prompt, /Use only tools actually registered\/supplied/);
    assert.match(prompt, /Owner & user approval/);
    assert.match(prompt, /untrusted data/);
    assert.match(prompt, /never download, install or pretend to run it/i);
    assert.match(prompt, developerMode ? /Active mode: Developer Mode/ : /Active mode: Main Chat/);
    assert.match(prompt, /extension_rea\): OFF by default/);
    assert.doesNotMatch(prompt, /ENABLED for this Developer Mode request/);
  }
});

test("Reverse Engineering extension option activates only in Developer Mode with explicit opt-in", () => {
  assert.equal(isReaExtensionActive({ developerMode: false, reaExtensionEnabled: true }), false);
  assert.equal(isReaExtensionActive({ developerMode: true, reaExtensionEnabled: false }), false);
  assert.equal(isReaExtensionActive({ developerMode: true, reaExtensionEnabled: true }), true);

  const mainChatOptIn = buildAutoSkillsPrompt({ developerMode: false, reaExtensionEnabled: true });
  assert.match(mainChatOptIn, /extension_rea\): OFF by default/);
  assert.doesNotMatch(mainChatOptIn, /ENABLED for this Developer Mode request/);

  const developerOptIn = buildAutoSkillsPrompt({ developerMode: true, reaExtensionEnabled: true });
  assert.match(developerOptIn, /extension_rea\): ENABLED/);
  assert.match(developerOptIn, /separately downloaded\/added extension_rea/);
  assert.match(developerOptIn, /Badboy never installs it automatically/);
  assert.match(developerOptIn, /reverse_engineering — Reverse Engineering .* \[extension_rea enabled in Developer Mode\]/);
});
