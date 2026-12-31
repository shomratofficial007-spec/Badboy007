import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTO_SKILL_IDS,
  BUILT_IN_AUTO_SKILLS,
  buildMobileAutoSkillsPrompt,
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
    const prompt = buildMobileAutoSkillsPrompt({ developerMode });
    for (const id of EXPECTED_IDS) assert.ok(prompt.includes(`- ${id} — `), `missing ${id}`);
    assert.match(prompt, /not extra tools/);
    assert.match(prompt, /Owner & user approval/);
    assert.match(prompt, /untrusted data/);
    assert.match(prompt, /extension_rea\): not bundled and never auto-downloaded or auto-installed/);
    assert.match(prompt, /built-in internal reverse_engineering skill via the Capability Layer/);
    assert.match(prompt, /All 12 categories have built-in internal skills \(Worker-side or authenticated device bridge\)/);
    assert.match(prompt, developerMode ? /Mode: Developer Mode/ : /Mode: Main Chat/);
  }
});

test('mobile Reverse Engineering guidance never claims the extension is enabled', () => {
  const prompt = buildMobileAutoSkillsPrompt({ developerMode: true });
  assert.match(prompt, /reverse_engineering — Reverse Engineering: Built-in internal reverse_engineering skill/);
  assert.match(prompt, /reverse_engineering[^]*never download\/install it/);
  assert.doesNotMatch(prompt, /ENABLED|enabled in Developer Mode/);
});
