import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // CI runs every package's tests at once on a small runner; the default
    // 5s can time out there on tests that take well under a second alone.
    testTimeout: 30_000,
  },
});
