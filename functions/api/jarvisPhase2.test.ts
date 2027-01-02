import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { tryExpoPush } from "./jarvisPhase2.ts";

describe("jarvisPhase2 tryExpoPush", () => {
  it("returns 0 when EXPO_PUSH_ENABLED is not set and does not call fetch", async () => {
    let fetchCalls = 0;
    const n = await tryExpoPush(
      {},
      ["ExponentPushToken[test]"],
      "t",
      "b",
      {},
      async () => {
        fetchCalls += 1;
        return new Response("should not be called");
      },
    );
    assert.equal(n, 0);
    assert.equal(fetchCalls, 0, "remote push must never be attempted when disabled");
  });

  it("sends when enabled and counts only ok tickets", async () => {
    let url = "";
    const n = await tryExpoPush(
      { EXPO_PUSH_ENABLED: "true" },
      ["ExponentPushToken[a]", "ExponentPushToken[b]", "ExponentPushToken[c]"],
      "Hello",
      "World",
      { kind: "briefing" },
      async (input) => {
        url = String(input);
        return new Response(
          JSON.stringify({ data: [{ status: "ok" }, { status: "error" }, { status: "ok" }] }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      },
    );
    assert.equal(n, 2, "only Expo tickets with status ok count as delivered");
    assert.equal(url, "https://exp.host/--/api/v2/push/send");
  });
});
