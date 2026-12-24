import assert from "node:assert/strict";
import { mock, test } from "node:test";

let stored: string | null = null;
mock.module("@react-native-async-storage/async-storage", {
  defaultExport: {
    getItem: async () => stored,
    setItem: async (_key: string, value: string) => { stored = value; },
  },
});

const storagePromise = import("./pluginStorage");

test("defaults to safe read-only plugins and persists owner toggles", async () => {
  const storage = await storagePromise;
  stored = null;
  const defaults = await storage.loadEnabledPluginIds();
  assert.ok(defaults.includes("web-research"));
  const next = await storage.setAgentPluginEnabled("slack-history", false);
  assert.equal(next.includes("slack-history"), false);
  assert.equal((await storage.loadEnabledPluginIds()).includes("slack-history"), false);
  await storage.setAgentPluginEnabled("slack-history", true);
  assert.equal((await storage.loadEnabledPluginIds()).includes("slack-history"), true);
});

test("capabilities plugin is opt-in and stays off by default", async () => {
  const storage = await storagePromise;
  stored = null;
  assert.equal((await storage.loadEnabledPluginIds()).includes("capabilities"), false);
  const enabled = await storage.setAgentPluginEnabled("capabilities", true);
  assert.equal(enabled.includes("capabilities"), true);
  assert.equal(enabled.length, 6);
  assert.equal((await storage.loadEnabledPluginIds()).includes("capabilities"), true);
  const disabled = await storage.setAgentPluginEnabled("capabilities", false);
  assert.equal(disabled.includes("capabilities"), false);
  assert.equal(disabled.length, 5);
});

test("rejects corrupt or unknown persisted plugin IDs", async () => {
  const storage = await storagePromise;
  stored = "{broken";
  await assert.rejects(storage.loadEnabledPluginIds(), SyntaxError);
  stored = JSON.stringify(["run-shell"]);
  await assert.rejects(storage.loadEnabledPluginIds(), /invalid/);
});
