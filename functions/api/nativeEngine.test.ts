import assert from "node:assert/strict";
import test from "node:test";
import {
  BADBOY_NATIVE_HARD_RULES,
  BADBOY_NATIVE_MODEL_ID,
  BADBOY_NATIVE_PROVIDER_ID,
  getBadboyNativeHardRulesPrompt,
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
