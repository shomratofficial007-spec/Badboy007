import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "functions/vitest/**/*.test.ts",
      "artifacts/mockup-sandbox/**/*.test.ts",
      "src/multilang/tests/**/*.test.ts",
    ],
    clearMocks: true,
    restoreMocks: true,
  },
});
