import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    // Published under a path, like GitHub Pages without a domain, so every
    // test also checks that links and assets carry the base path.
    env: { MARGAYA_SITE_URL: "https://example.github.io/Margaya" },
    environment: "jsdom",
    include: ["{app,components,lib}/**/*.test.{ts,tsx}"],
  },
});
