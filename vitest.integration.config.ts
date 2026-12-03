import { defineConfig } from "vitest/config";
import path from "node:path";
import { serialDatabaseTests } from "./vitest.serial-db";

// Integration tests: need Docker, so they are NOT part of `npm run test`. Run them with scripts/test-ingestion-timer.sh.
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["integration/**/*.itest.ts"],
    // the account-deletion test needs its own stack (auth service + gateway): scripts/test-delete-account.sh runs it
    exclude: ["integration/delete-account.itest.ts", "node_modules/**"],
    testTimeout: 180_000,
    hookTimeout: 120_000,
    ...serialDatabaseTests(),
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      "server-only": path.resolve(__dirname, "./test-stubs/server-only.ts"),
    },
  },
});
