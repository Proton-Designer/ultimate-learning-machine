import { defineConfig } from "vitest/config";
import path from "node:path";
import { serialDatabaseTests } from "./vitest.serial-db";

// The notification flows on a local database (scripts/test-notifications.sh). Not part of `npm run test` (needs Docker).
export default defineConfig({
  test: { globals: true, environment: "node", include: ["integration-notifications/**/*.itest.ts"], testTimeout: 120_000, hookTimeout: 120_000, ...serialDatabaseTests() },
  resolve: { alias: { "@": path.resolve(__dirname, "."), "server-only": path.resolve(__dirname, "./test-stubs/server-only.ts") } },
});
