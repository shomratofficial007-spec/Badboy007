import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTO_SKILL_IDS,
  BUILT_IN_AUTO_SKILLS,
  buildMobileAutoSkillsPrompt,
  isReaAutoSkillActive,
} from './autoSkills';

const EXPECTED_IDS = [
  'file_management',
  'web_information',
  'image_video_generation',
  'browser_control',
  'mini_app_development',
  'reverse_engineering',
  'pet_pack',
  'language_translation',
  'ui_design',
  'content_classification',
  'subagent',
  'session_worktree',
];

test('mobile auto-skills cover all 12 capability categories in stable order', () => {
  assert.equal(BUILT_IN_AUTO_SKILLS.length, 12);
  assert.deepEqual(AUTO_SKILL_IDS, EXPECTED_IDS);
  for (const skill of BUILT_IN_AUTO_SKILLS) {
    assert.ok(skill.title.length > 0);
    assert.ok(skill.guidance.length > 20);
  }
});

test('mobile auto-skill prompt covers Main Chat and Developer Mode without granting tools', () => {
  for (const developerMode of [false, true]) {
    const prompt = buildMobileAutoSkillsPrompt({ developerMode, reaExtensionEnabled: false });
    for (const id of EXPECTED_IDS) assert.ok(prompt.includes(`- ${id} — `), `missing ${id}`);
    assert.match(prompt, /not extra tools/);
    assert.match(prompt, /Owner & user approval/);
    assert.match(prompt, /untrusted data/);
    assert.match(prompt, /extension_rea option: OFF by default/);
    assert.match(prompt, developerMode ? /Mode: Developer Mode/ : /Mode: Main Chat/);
  }
});

test('mobile Reverse Engineering option requires Developer Mode and explicit opt-in', () => {
  assert.equal(isReaAutoSkillActive({ developerMode: false, reaExtensionEnabled: true }), false);
  assert.equal(isReaAutoSkillActive({ developerMode: true, reaExtensionEnabled: false }), false);
  assert.equal(isReaAutoSkillActive({ developerMode: true, reaExtensionEnabled: true }), true);

  const main = buildMobileAutoSkillsPrompt({ developerMode: false, reaExtensionEnabled: true });
  assert.match(main, /extension_rea option: OFF by default/);
  assert.doesNotMatch(main, /extension_rea option: ENABLED/);

  const developer = buildMobileAutoSkillsPrompt({ developerMode: true, reaExtensionEnabled: true });
  assert.match(developer, /extension_rea option: ENABLED in Developer Mode/);
  assert.match(developer, /still requires the separately added connected extension_rea MCP/);
  assert.match(developer, /never install it/);
});
