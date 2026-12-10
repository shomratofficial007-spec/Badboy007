import assert from "node:assert/strict";
import test from "node:test";
import {
  BADBOY_NATIVE_HARD_RULES,
  BADBOY_NATIVE_MODEL_ID,
  BADBOY_NATIVE_PROVIDER_ID,
  getBadboyNativeHardRulesPrompt,
  getBadboyNativeModelId,
  isNativeEngineConfigured,
  runNativeCompletion,
  type WorkersAiBinding,
} from "./nativeEngine.ts";

function streamFrom(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

test("hard rules require owner permission and forbid invented tools", () => {
  const prompt = getBadboyNativeHardRulesPrompt();
  assert.match(prompt, /OWNER PERMISSION FIRST/);
  assert.match(prompt, /ALLOWLIST ONLY/);
  assert.match(prompt, /never execute them yourself/);
  assert.match(prompt, /single-use owner approval/);
  assert.ok(BADBOY_NATIVE_HARD_RULES.length >= 5);
});

test("native engine reports unconfigured honestly instead of falling back", async () => {
  assert.equal(isNativeEngineConfigured({}), false);
  assert.equal(isNativeEngineConfigured({ AI: { run: async () => ({}) } }), true);
  const response = await runNativeCompletion({}, [{ role: "user", content: "hi" }]);
  assert.equal(response.status, 503);
  const payload = await response.json() as { code?: string; error?: { message?: string } };
  assert.equal(payload.code, "BADBOY_NATIVE_ENGINE_NOT_CONFIGURED");
  assert.match(payload.error?.message ?? "", /not configured/);
});

test("non-stream completion extracts text and normalizes tool calls", async () => {
  const calls: Array<{ model: string; input: Record<string, unknown> }> = [];
  const ai: WorkersAiBinding = {
    run: async (model, input) => {
      calls.push({ model, input });
      return {
        response: "",
        tool_calls: [{ name: "calculator", arguments: { expression: "6 * 7" } }],
      };
    },
  };
  const response = await runNativeCompletion(
    { AI: ai },
    [
      { role: "system", content: "You are Badboy." },
      {
        role: "user",
        content: [{ type: "text", text: "6 * 7?" }],
      },
    ],
    { tools: true, toolDefinitions: [{ type: "function", function: { name: "calculator" } }] },
  );
  assert.equal(response.status, 200);
  const body = await response.json() as { choices: Array<{ message: { content: string; tool_calls?: unknown } }> };
  assert.deepEqual(body.choices[0].message.tool_calls, [{
    id: "badboy-native-call-1",
    type: "function",
    function: { name: "calculator", arguments: JSON.stringify({ expression: "6 * 7" }) },
  }]);
  assert.equal(calls[0].model, BADBOY_NATIVE_MODEL_ID);
  const sentMessages = calls[0].input.messages as Array<{ role: string; content: string }>;
  assert.equal(sentMessages[1].content, "6 * 7?");
});

test("stream completion converts Workers AI chunks to OpenAI-style SSE without leaking the model id", async () => {
  const ai: WorkersAiBinding = {
    run: async (_model, input) => {
      assert.equal(input.stream, true);
      return streamFrom([
        'data: {"response":"হ্যালো"}\n\n',
        'data: {"response":" world"}\n\n',
      ]);
    },
  };
  const response = await runNativeCompletion(
    { AI: ai },
    [{ role: "user", content: "hello" }],
    { stream: true },
  );
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.match(text, /"delta":\{"content":"হ্যালো"\}/);
  assert.match(text, /data: \[DONE\]/);
  assert.doesNotMatch(text, /@cf\//);
  assert.equal(BADBOY_NATIVE_PROVIDER_ID, "badboy-native");
});

test("a native engine failure propagates after exactly one attempt (no fallback)", async () => {
  let attempts = 0;
  const ai: WorkersAiBinding = {
    run: async () => {
      attempts += 1;
      throw new Error("native unavailable");
    },
  };
  await assert.rejects(
    runNativeCompletion({ AI: ai }, [{ role: "user", content: "hi" }]),
    /native unavailable/,
  );
  assert.equal(attempts, 1);
});

test("model id override is server-side only and blank falls back to the default", () => {
  assert.equal(getBadboyNativeModelId({ BADBOY_NATIVE_MODEL: " @cf/custom/model " }), "@cf/custom/model");
  assert.equal(getBadboyNativeModelId({ BADBOY_NATIVE_MODEL: "   " }), BADBOY_NATIVE_MODEL_ID);
  assert.equal(getBadboyNativeModelId({}), BADBOY_NATIVE_MODEL_ID);
  assert.equal(isNativeEngineConfigured(null), false);
  assert.equal(isNativeEngineConfigured(undefined), false);
  assert.equal(isNativeEngineConfigured({ AI: {} as never }), false);
});

test("non-stream extraction handles every Workers AI response shape", async () => {
  const cases: Array<[unknown, string]> = [
    ["plain string result", "plain string result"],
    [{ content: "content-field" }, "content-field"],
    [{ result: { response: "nested response" } }, "nested response"],
    [{ choices: [{ message: { content: "choice text" } }] }, "choice text"],
    [{
      choices: [{
        message: {
          content: [
            { type: "text", text: "part1 " },
            { type: "image_url", image_url: { url: "data:x" } },
            null,
            "raw",
          ],
        },
      }],
    }, "part1 "],
    [{ result: { choices: [{ message: { content: "nested choice" } }] } }, "nested choice"],
    [{}, ""],
    [null, ""],
    [42, ""],
  ];
  for (const [result, expected] of cases) {
    const ai: WorkersAiBinding = { run: async () => result };
    const response = await runNativeCompletion({ AI: ai }, [{ role: "user", content: "hi" }]);
    const body = await response.json() as { choices: Array<{ message: { content: string } }> };
    assert.equal(body.choices[0].message.content, expected);
  }
});

test("tool call extraction normalizes every shape and drops invalid entries", async () => {
  const cases: Array<[unknown, unknown]> = [
    [{ tool_calls: [null, { arguments: {} }, "x"] }, undefined],
    [
      { tool_calls: [{ id: "call-9", function: { name: "calculator", arguments: "{\"expression\":\"1+1\"}" } }] },
      [{ id: "call-9", type: "function", function: { name: "calculator", arguments: "{\"expression\":\"1+1\"}" } }],
    ],
    [
      { result: { tool_calls: [{ name: "current_datetime", arguments: {} }] } },
      [{ id: "badboy-native-call-1", type: "function", function: { name: "current_datetime", arguments: "{}" } }],
    ],
    [
      { choices: [{ message: { content: "", tool_calls: [{ name: "count_words", arguments: { text: "hi" } }] } }] },
      [{ id: "badboy-native-call-1", type: "function", function: { name: "count_words", arguments: "{\"text\":\"hi\"}" } }],
    ],
  ];
  for (const [result, expected] of cases) {
    const ai: WorkersAiBinding = { run: async () => result };
    const response = await runNativeCompletion({ AI: ai }, [{ role: "user", content: "hi" }]);
    const body = await response.json() as { choices: Array<{ message: { tool_calls?: unknown } }> };
    assert.deepEqual(body.choices[0].message.tool_calls, expected);
  }
});

test("message mapping keeps tool results, normalizes calls, and flattens content parts", async () => {
  let captured: Record<string, unknown> = {};
  const ai: WorkersAiBinding = {
    run: async (_model, input) => {
      captured = input;
      return { response: "ok" };
    },
  };
  await runNativeCompletion({ AI: ai }, [
    { role: "system", content: "sys" },
    { role: "user", content: [{ type: "text", text: "look" }, { type: "image_url", image_url: { url: "data:x" } }] },
    { role: "assistant", content: "", tool_calls: [{ name: "calculator", arguments: { expression: "1+1" } }] },
    { role: "tool", tool_call_id: "call-1", name: "calculator", content: "2" },
    { role: "user" },
  ], {
    tools: true,
    toolDefinitions: [{ type: "function", function: { name: "calculator" } }],
    responseFormat: "json_object",
    maxTokens: 1234,
  });
  assert.deepEqual(captured.messages, [
    { role: "system", content: "sys" },
    { role: "user", content: "look" },
    {
      role: "assistant",
      content: "",
      tool_calls: [{ id: "badboy-native-call-1", type: "function", function: { name: "calculator", arguments: "{\"expression\":\"1+1\"}" } }],
    },
    { role: "tool", content: "2", tool_call_id: "call-1", name: "calculator" },
    { role: "user", content: "" },
  ]);
  assert.equal(captured.max_tokens, 1234);
  assert.deepEqual(captured.response_format, { type: "json_object" });
  assert.equal(captured.tool_choice, "auto");
});

test("stream conversion handles raw text, nested, delta, and unknown chunks", async () => {
  const ai: WorkersAiBinding = {
    run: async () => streamFrom([
      'data: "plain-string"\n\n',
      'data: {"content":"content-field"}\n\n',
      'data: {"result":{"response":"nested-field"}}\n\n',
      'data: {"choices":[{"delta":{"content":"delta-field"}}]}\n\n',
      "data: [DONE]\n\n",
      "raw-text-chunk\n\n",
      'data: {"unknown":123}\n\n',
    ]),
  };
  const response = await runNativeCompletion({ AI: ai }, [{ role: "user", content: "hi" }], { stream: true });
  const text = await response.text();
  for (const expected of ["plain-string", "content-field", "nested-field", "delta-field", "raw-text-chunk"]) {
    assert.ok(text.includes(expected), `missing delta: ${expected}`);
  }
  assert.equal((text.match(/\[DONE\]/g) ?? []).length, 1);
});

test("stream mode with a non-stream result emits one chunk and DONE", async () => {
  const ai: WorkersAiBinding = { run: async () => ({ response: "one-shot" }) };
  const response = await runNativeCompletion({ AI: ai }, [{ role: "user", content: "hi" }], { stream: true });
  const text = await response.text();
  assert.match(text, /one-shot/);
  assert.match(text, /data: \[DONE\]/);
});

test("an already-aborted signal cancels the source stream without emitting", async () => {
  let sourceCancelled = false;
  const encoder = new TextEncoder();
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"response":"x"}\n\n'));
    },
    cancel() {
      sourceCancelled = true;
    },
  });
  const ai: WorkersAiBinding = { run: async () => source };
  const controller = new AbortController();
  controller.abort();
  const response = await runNativeCompletion(
    { AI: ai },
    [{ role: "user", content: "hi" }],
    { stream: true, signal: controller.signal },
  );
  assert.equal(await response.text(), "");
  assert.equal(sourceCancelled, true);
});

test("consumer cancel propagates to the source stream", async () => {
  let sourceCancelled = false;
  const encoder = new TextEncoder();
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"response":"first"}\n\n'));
    },
    cancel() {
      sourceCancelled = true;
    },
  });
  const ai: WorkersAiBinding = { run: async () => source };
  const response = await runNativeCompletion({ AI: ai }, [{ role: "user", content: "hi" }], { stream: true });
  const reader = response.body!.getReader();
  const first = await reader.read();
  assert.match(new TextDecoder().decode(first.value), /first/);
  await reader.cancel();
  assert.equal(sourceCancelled, true);
});

test("a source stream error keeps the partial text and omits DONE", async () => {
  const encoder = new TextEncoder();
  const source = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode('data: {"response":"partial"}\n\n'));
      await new Promise((resolve) => setTimeout(resolve, 10));
      controller.error(new Error("source broke"));
    },
  });
  const ai: WorkersAiBinding = { run: async () => source };
  const response = await runNativeCompletion({ AI: ai }, [{ role: "user", content: "hi" }], { stream: true });
  const text = await response.text();
  assert.match(text, /partial/);
  assert.doesNotMatch(text, /\[DONE\]/);
});
