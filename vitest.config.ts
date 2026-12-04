import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

// Two projects, one run: `.tsx` tests render components and get jsdom; `.ts`
// tests are plain logic and run in Node. A `.ts` test that needs a DOM opts in
// with a first-line `// @vitest-environment jsdom` docblock.
const shared = {
  globals: true,
  setupFiles: ["./vitest.setup.ts"],
  exclude: ["node_modules", ".next", "e2e", "mobile/**"],
};

export default defineConfig({
  plugins: [react()],
  test: {
    projects: [
      { extends: true, test: { ...shared, name: "dom", environment: "jsdom", include: ["**/__tests__/**/*.test.tsx"] } },
      { extends: true, test: { ...shared, name: "node", environment: "node", include: ["**/__tests__/**/*.test.ts"] } },
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      // See test-stubs/server-only.ts: keeps the real build-time guard while
      // letting server-only modules be unit tested.
      "server-only": path.resolve(__dirname, "./test-stubs/server-only.ts"),
    },
  },
});
