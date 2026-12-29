import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LocalAgenticWorkflowError,
  buildSelectedLanguageInstruction,
  evaluateSafeExpression,
  isSupportedGroqFallbackModel,
  normalizeLocalOmniRouteBaseUrl,
  resolveLocalResponseLanguage,
  runLocalAgenticWorkflow,
} from './localOmniRouteCore';

test('local OmniRoute accepts only loopback/private HTTP or HTTPS hosts', () => {
  assert.equal(normalizeLocalOmniRouteBaseUrl('http://127.0.0.1:8080/v1'), 'http://127.0.0.1:8080/v1');
  assert.equal(normalizeLocalOmniRouteBaseUrl('http://localhost:8080/v1'), 'http://localhost:8080/v1');
  assert.equal(normalizeLocalOmniRouteBaseUrl('http://192.168.1.20:8080/v1'), 'http://192.168.1.20:8080/v1');
  assert.equal(normalizeLocalOmniRouteBaseUrl('https://192.168.1.20:8443/v1'), 'https://192.168.1.20:8443/v1');
  for (const value of [
    'http://router.example.com/v1',
    'https://router.example.com/v1',
    'http://8.8.8.8:8080/v1',
    'http://172.32.0.1:8080/v1',
    'http://10.0.0.1:8080/v1?token=secret',
    'http://user:pass@127.0.0.1:8080/v1',
    'http://0.0.0.0:8080/v1',
    'file:///etc/passwd',
    'not-a-url',
  ]) {
    assert.throws(() => normalizeLocalOmniRouteBaseUrl(value), value);
  }
});

test('local calculator evaluates safe arithmetic and rejects code or division by zero', () => {
  assert.equal(evaluateSafeExpression('2 + 3 * (4 - 1)'), 11);
  assert.equal(evaluateSafeExpression('-8 / 2 + 1'), -3);
  assert.throws(() => evaluateSafeExpression('globalThis.process'));
  assert.throws(() => evaluateSafeExpression('1 / 0'));
});

test('Groq backup accepts only live plain Groq model IDs and rejects retired or free-router IDs', () => {
  assert.equal(isSupportedGroqFallbackModel('qwen/qwen3.8-27b'), true);
  assert.equal(isSupportedGroqFallbackModel('llama-3.3-70b-versatile'), true);
  assert.equal(isSupportedGroqFallbackModel('openrouter/free'), false);
  assert.equal(isSupportedGroqFallbackModel('nvidia/nemotron-3-ultra-550b-a55b:free'), false);
  assert.equal(isSupportedGroqFallbackModel('nvidia/nemotron-3.5-lightning:free'), false);
  assert.equal(isSupportedGroqFallbackModel('recursive/flint-v1.1:free'), false);
  assert.equal(isSupportedGroqFallbackModel('groq/free'), false);
  assert.equal(isSupportedGroqFallbackModel('gpt-4o-mini'), false);
  assert.equal(isSupportedGroqFallbackModel('openrouter/auto'), false);
  assert.equal(isSupportedGroqFallbackModel(''), false);
});

test('selected locale names the response language and keeps one pure language', () => {
  assert.equal(resolveLocalResponseLanguage(''), 'Bengali (Bangla)');
  assert.equal(resolveLocalResponseLanguage('bn-BD'), 'Bengali (Bangla)');
  assert.equal(resolveLocalResponseLanguage('en-GB'), 'English');
  assert.equal(resolveLocalResponseLanguage('fr-FR'), 'French');
  assert.equal(resolveLocalResponseLanguage('ar-SA'), 'Arabic');

  const bangla = buildSelectedLanguageInstruction('bn-BD');
  assert.match(bangla, /Language preference: bn-BD/);
  assert.match(bangla, /Reply by default in Bengali \(Bangla\)/);
  assert.match(bangla, /explicitly asks you to reply in a different language/);
  assert.match(bangla, /Never mix multiple languages/);
  assert.match(bangla, /code, commands, URLs/);
  assert.match(bangla, /Bangla transliteration or a simpler Bangla phrase/);
  assert.doesNotMatch(bangla, /English word/);

  const french = buildSelectedLanguageInstruction('fr-FR');
  assert.match(french, /Language preference: fr-FR/);
  assert.match(french, /Reply by default in French/);
  assert.match(french, /explicitly asks you to reply in a different language/);
  assert.match(french, /Never mix multiple languages/);
  assert.match(french, /code, commands, URLs/);
  assert.match(french, /plain word in that same language/);
  assert.doesNotMatch(french, /Bangla transliteration/);
});

test('a non-Bangla locale drives planner, tool, reviewer, and final prompts', async () => {
  const systems: string[] = [];
  let finalPrompt = '';
  await runLocalAgenticWorkflow({
    message: 'Bonjour, donne-moi une réponse courte.',
    personality: 'Language preference: bn-BD',
    voiceLanguage: 'fr-FR',
    developerMode: false,
    history: [],
    memoryContext: '',
    skillContext: '',
    enabledPlugins: [],
    attachments: [],
    requestCompletion: async (messages) => {
      const system = String(messages[0]?.content ?? '');
      systems.push(system);
      if (system.includes('Badboy Planner')) {
        return { content: JSON.stringify({ goal: 'Répondre', steps: [{ id: '1', task: 'Répondre brièvement', success_criteria: 'Réponse correcte' }], risks: [] }), toolCalls: [] };
      }
      if (system.includes('Badboy Tool Calling Agent')) return { content: 'Aucun outil nécessaire.', toolCalls: [] };
      if (system.includes('Badboy Reviewer')) return { content: 'Rien à corriger.', toolCalls: [] };
      throw new Error('Unexpected completion stage');
    },
    executeTool: async () => ({ ok: true, result: {} }),
    streamFinal: async (messages, onChunk) => {
      finalPrompt = String(messages.at(-1)?.content ?? '');
      onChunk('Bonjour !');
    },
    onChunk: () => undefined,
  });
  assert.equal(systems.length, 3);
  for (const system of systems) {
    assert.match(system, /French \(fr-FR\)/);
    assert.doesNotMatch(system, /reply in Bangla|Review notes in Bangla|Write values in Bangla/i);
  }
  // The stale personality text must not override the authoritative locale instruction.
  const system = systems[0]!;
  assert.ok(system.indexOf('French (fr-FR)') > system.indexOf('Language preference: bn-BD'));
  assert.match(finalPrompt, /French \(fr-FR\)/);
  assert.doesNotMatch(finalPrompt, /in Bangla/i);
});

test('Local OmniRoute executes Planner, Tool Calling, Executor, Reviewer and Synthesizer in order', async () => {
  const stages: string[] = [];
  const toolCalls: string[] = [];
  let executorRequests = 0;
  const output: string[] = [];
  await runLocalAgenticWorkflow({
    message: '2 + 2 কত?',
    personality: 'helpful',
    voiceLanguage: 'bn-BD',
    developerMode: false,
    history: [],
    memoryContext: '',
    skillContext: '',
    enabledPlugins: [],
    attachments: [],
    onStage: (agent, status) => { if (status === 'started') stages.push(agent); },
    requestCompletion: async (messages) => {
      const system = String(messages[0]?.content ?? '');
      if (system.includes('Badboy Planner')) {
        return { content: JSON.stringify({ goal: 'হিসাব', steps: [{ id: '1', task: 'হিসাব', success_criteria: 'ফল পাওয়া' }], risks: [] }), toolCalls: [] };
      }
      if (system.includes('Badboy Tool Calling Agent')) {
        executorRequests += 1;
        if (executorRequests === 1) {
          return { content: '', toolCalls: [{ id: 'call-1', type: 'function', function: { name: 'calculator', arguments: '{"expression":"2 + 2"}' } }] };
        }
        return { content: 'ফলাফল ৪', toolCalls: [] };
      }
      if (system.includes('Badboy Reviewer')) return { content: 'হিসাব সঠিক', toolCalls: [] };
      throw new Error('Unexpected completion stage');
    },
    executeTool: async (name, args) => {
      toolCalls.push(name);
      assert.deepEqual(JSON.parse(args), { expression: '2 + 2' });
      return { ok: true, result: { value: 4 } };
    },
    streamFinal: async (_messages, onChunk) => { onChunk('উত্তর ৪'); },
    onChunk: (chunk) => output.push(chunk),
  });
  assert.deepEqual(stages, ['planner', 'tool-calling', 'executor', 'tool-calling', 'reviewer', 'synthesizer']);
  assert.deepEqual(toolCalls, ['calculator']);
  assert.deepEqual(output, ['উত্তর ৪']);
});

test('fast local chat streams one completion without planner, tools, or reviewer', async () => {
  const stages: string[] = [];
  const output: string[] = [];
  let completions = 0;
  let streams = 0;
  await runLocalAgenticWorkflow({
    message: 'হ্যালো',
    personality: 'helpful',
    voiceLanguage: 'bn-BD',
    developerMode: false,
    mode: 'single',
    history: [],
    memoryContext: '',
    skillContext: '',
    enabledPlugins: [],
    attachments: [],
    requestCompletion: async () => { completions += 1; throw new Error('single-pass must not use non-streaming completion'); },
    executeTool: async () => { throw new Error('single-pass must not execute tools'); },
    streamFinal: async (messages, onChunk, maxTokens) => {
      streams += 1;
      assert.equal(messages.at(-1)?.content, 'হ্যালো');
      assert.equal(maxTokens, 1400);
      onChunk('দ্রুত উত্তর');
    },
    onChunk: (chunk) => output.push(chunk),
    onStage: (stage, status) => { if (status === 'started') stages.push(stage); },
  });
  assert.equal(completions, 0);
  assert.equal(streams, 1);
  assert.deepEqual(output, ['দ্রুত উত্তর']);
  assert.deepEqual(stages, ['synthesizer']);
});

test('the live clock survives a maximum-length custom personality', async () => {
  let systemPrompt = '';
  await runLocalAgenticWorkflow({
    message: 'আজ কী তারিখ?',
    personality: 'x'.repeat(1000),
    temporalContext: 'Live device clock (authoritative): TEST-CLOCK',
    voiceLanguage: 'bn-BD',
    developerMode: false,
    mode: 'single',
    history: [],
    memoryContext: '',
    skillContext: '',
    enabledPlugins: [],
    attachments: [],
    requestCompletion: async () => { throw new Error('single-pass must not use non-streaming completion'); },
    executeTool: async () => { throw new Error('single-pass must not execute tools'); },
    streamFinal: async (messages, onChunk) => {
      systemPrompt = String(messages[0]?.content ?? '');
      onChunk('আজ টেস্ট তারিখ।');
    },
    onChunk: () => undefined,
  });
  assert.match(systemPrompt, /TEST-CLOCK/);
  assert.equal(systemPrompt.includes('x'.repeat(1000)), true);
});

test('local tools mode keeps tool calling but skips planner and reviewer', async () => {
  const stages: string[] = [];
  const output: string[] = [];
  let toolRequests = 0;
  await runLocalAgenticWorkflow({
    message: '2 + 2 কত?',
    personality: 'helpful',
    voiceLanguage: 'bn-BD',
    developerMode: false,
    mode: 'tools',
    history: [],
    memoryContext: '',
    skillContext: '',
    enabledPlugins: [],
    attachments: [],
    requestCompletion: async (messages, options) => {
      assert.doesNotMatch(String(messages[0]?.content), /Badboy Planner|Badboy Reviewer/);
      assert.equal(options?.timeoutMs, 8_000);
      toolRequests += 1;
      if (toolRequests === 1) {
        return { content: '', toolCalls: [{ id: 'calc-1', type: 'function', function: { name: 'calculator', arguments: '{"expression":"2 + 2"}' } }] };
      }
      return { content: 'ফলাফল ৪', toolCalls: [] };
    },
    executeTool: async () => ({ ok: true, result: { value: 4 } }),
    streamFinal: async (messages, onChunk, maxTokens) => {
      assert.match(String(messages.at(-1)?.content), /Tool findings:[\s\S]*ফলাফল ৪/);
      assert.equal(maxTokens, 1800);
      onChunk('উত্তর ৪');
    },
    onChunk: (chunk) => output.push(chunk),
    onStage: (stage, status) => { if (status === 'started') stages.push(stage); },
  });
  assert.deepEqual(stages, ['tool-calling', 'executor', 'tool-calling', 'synthesizer']);
  assert.deepEqual(output, ['উত্তর ৪']);
});

test('Planner retries without response_format only when the router explicitly rejects it', async () => {
  let plannerCalls = 0;
  const plan = JSON.stringify({
    goal: 'উত্তর তৈরি করা',
    steps: [{ id: 'step-1', task: 'অনুরোধ বিশ্লেষণ', success_criteria: 'সঠিক উত্তর' }],
    risks: [],
  });
  let finalText = '';
  await runLocalAgenticWorkflow({
    message: 'একটি ছোট উত্তর দাও',
    personality: 'precise',
    developerMode: false,
    voiceLanguage: 'bn-BD',
    history: [],
    memoryContext: '',
    skillContext: '',
    enabledPlugins: [],
    attachments: [],
    requestCompletion: async (messages, options) => {
      const system = String(messages[0]?.content ?? '');
      if (system.includes('Badboy Planner')) {
        plannerCalls += 1;
        if (options?.responseFormat === 'json_object') throw new Error('400 response_format is not supported');
        return { content: plan, toolCalls: [] };
      }
      if (system.includes('Badboy Tool Calling Agent')) return { content: 'No tools needed.', toolCalls: [] };
      return { content: 'review passed', toolCalls: [] };
    },
    executeTool: async () => ({ ok: true, result: {} }),
    onChunk: (chunk) => { finalText += chunk; },
    streamFinal: async (_messages, onText) => onText('সম্পন্ন'),
  });
  assert.equal(plannerCalls, 2);
  assert.equal(finalText, 'সম্পন্ন');
});

test('Local OmniRoute exposes executed-tool count so a failed workflow is never replayed on fallback', async () => {
  let executorRequests = 0;
  let executedTools = 0;
  const failedStages: Array<{ stage: string; status: string }> = [];
  await assert.rejects(
    () => runLocalAgenticWorkflow({
      message: '2 + 2',
      personality: '',
      voiceLanguage: 'bn-BD',
      developerMode: false,
      history: [],
      memoryContext: '',
      skillContext: '',
      enabledPlugins: [],
      attachments: [],
      onStage: (stage, status) => failedStages.push({ stage, status }),
      requestCompletion: async (messages) => {
        const system = String(messages[0]?.content ?? '');
        if (system.includes('Badboy Planner')) {
          return { content: JSON.stringify({ goal: 'হিসাব', steps: [{ id: '1', task: 'হিসাব', success_criteria: 'ফল' }], risks: [] }), toolCalls: [] };
        }
        if (system.includes('Badboy Tool Calling Agent')) {
          executorRequests += 1;
          if (executorRequests === 1) {
            return { content: '', toolCalls: [{ id: 'call-1', type: 'function', function: { name: 'calculator', arguments: '{"expression":"2+2"}' } }] };
          }
          throw new Error('local model disconnected');
        }
        throw new Error('Unexpected completion stage');
      },
      executeTool: async () => { executedTools += 1; return { ok: true, result: 4 }; },
      streamFinal: async () => {},
      onChunk: () => {},
    }),
    (error: unknown) => {
      assert.ok(error instanceof LocalAgenticWorkflowError);
      assert.equal(error.toolCallsExecuted, 1);
      assert.equal(executedTools, 1);
      assert.deepEqual(failedStages.at(-1), { stage: 'tool-calling', status: 'failed' });
      return true;
    },
  );
});


test('Local OmniRoute injects all 12 auto-skills and gates extension_rea in Developer Mode', async () => {
  const systemPrompts: string[] = [];
  for (const input of [
    { developerMode: false, reaExtensionEnabled: true },
    { developerMode: true, reaExtensionEnabled: false },
    { developerMode: true, reaExtensionEnabled: true },
  ]) {
    await runLocalAgenticWorkflow({
      message: 'hello',
      personality: 'helpful',
      voiceLanguage: 'en-US',
      developerMode: input.developerMode,
      reaExtensionEnabled: input.reaExtensionEnabled,
      mode: 'single',
      history: [],
      memoryContext: '',
      skillContext: '',
      enabledPlugins: [],
      attachments: [],
      requestCompletion: async () => ({ content: '', toolCalls: [] }),
      executeTool: async () => ({ ok: true, result: {} }),
      streamFinal: async (messages, onChunk) => {
        systemPrompts.push(String(messages[0]?.content ?? ''));
        onChunk('ok');
      },
      onChunk: () => undefined,
    });
  }
  assert.equal(systemPrompts.length, 3);
  for (const prompt of systemPrompts) {
    assert.match(prompt, /BADBOY AUTO-SKILLS \(12 built-in capability categories/);
    for (const id of [
      'file_management', 'web_information', 'image_video_generation', 'browser_control',
      'mini_app_development', 'reverse_engineering', 'pet_pack', 'language_translation',
      'ui_design', 'content_classification', 'subagent', 'session_worktree',
    ]) {
      assert.ok(prompt.includes(`- ${id} — `), `missing ${id}`);
    }
    assert.match(prompt, /not extra tools/);
    assert.match(prompt, /Owner & user approval/);
  }
  assert.match(systemPrompts[0], /Mode: Main Chat/);
  assert.match(systemPrompts[0], /extension_rea option: OFF by default/);
  assert.doesNotMatch(systemPrompts[0], /extension_rea option: ENABLED/);
  assert.match(systemPrompts[1], /Mode: Developer Mode/);
  assert.match(systemPrompts[1], /extension_rea option: OFF by default/);
  assert.match(systemPrompts[2], /Mode: Developer Mode/);
  assert.match(systemPrompts[2], /extension_rea option: ENABLED in Developer Mode/);
});
