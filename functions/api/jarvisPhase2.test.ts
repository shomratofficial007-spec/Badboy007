import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { tryExpoPush } from "./jarvisPhase2.ts";

describe("jarvisPhase2 tryExpoPush", () => {
  it("returns 0 when EXPO_PUSH_ENABLED is not set", async () => {
    const n = await tryExpoPush(
      {},
      ["ExponentPushToken[test]"],
      "t",
      "b",
      {},
      async () => new Response("should not be called"),
    );
    assert.equal(n, 0);
  });

  it("sends when enabled and counts ok tickets", async () => {
    const n = await tryExpoPush(
      { EXPO_PUSH_ENABLED: "true" },
      ["ExponentPushToken[test]"],
      "Hello",
      "World",
      { kind: "briefing" },
      async () =>
        new Response(JSON.stringify({ data: [{ status: "ok" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    assert.equal(n, 1);
  });
});
