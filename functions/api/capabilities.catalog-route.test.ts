/**
 * Catalog route tests for handleCapabilityRequest GET /api/capabilities/catalog
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { handleCapabilityRequest } from "./capabilities.ts";
import { CAPABILITY_CATEGORY_COUNT } from "./capabilityCatalog.ts";

function mockDb(): any {
  return {
    prepare() {
      return {
        bind() {
          return this;
        },
        async all() {
          return { results: [] };
        },
        async first() {
          return null;
        },
        async run() {
          return {};
        },
      };
    },
  };
}

describe("GET /api/capabilities/catalog", () => {
  it("returns 401 when owner identity is missing", async () => {
    const res = await handleCapabilityRequest(
      new Request("https://worker.example/api/capabilities/catalog", { method: "GET" }),
      "/api/capabilities/catalog",
      { AGENT_DB: mockDb() },
      "",
    );
    assert.equal(res.status, 401);
    const body = (await res.json()) as { code?: string };
    assert.equal(body.code, "UNAUTHORIZED");
  });

  it("returns 200 with exactly 12 categories for verified owner", async () => {
    const res = await handleCapabilityRequest(
      new Request("https://worker.example/api/capabilities/catalog", { method: "GET" }),
      "/api/capabilities/catalog",
      { AGENT_DB: mockDb() },
      "owner-test-id",
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { categories: unknown[] };
    assert.ok(Array.isArray(body.categories));
    assert.equal(body.categories.length, CAPABILITY_CATEGORY_COUNT);
    assert.equal(body.categories.length, 12);
  });
});
