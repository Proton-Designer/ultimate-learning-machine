// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The five database test configs must keep their files one at a time whatever the environment says (the job queue sets VITEST_MAX_WORKERS,
 * which Vitest lets win over fileParallelism: false). Each config applies vitest.serial-db.ts, which puts the variable back to 1 while the
 * config loads. scripts/check-serial-db-tests.sh proves with real test files that this works; this test proves that every one of the five configs
 * really uses it, so a new config or a careless edit cannot bring the parallel runs back.
 */
const CONFIGS = ["vitest.integration.config", "vitest.connector.config", "vitest.delete-account.config", "vitest.notifications.config", "vitest.promotions.config"];
let before: string | undefined;
beforeEach(() => {
  before = process.env.VITEST_MAX_WORKERS;
  vi.resetModules();
});
afterEach(() => {
  if (before === undefined) delete process.env.VITEST_MAX_WORKERS;
  else process.env.VITEST_MAX_WORKERS = before;
});

describe("database test configs run one file at a time", () => {
  it.each(CONFIGS)("%s: with VITEST_MAX_WORKERS=4 in the environment, loading it puts the variable back to 1 and keeps fileParallelism off", async (name) => {
    process.env.VITEST_MAX_WORKERS = "4";
    const mod = (await import(`../${name}`)) as { default: { test?: { fileParallelism?: boolean; maxWorkers?: number } } };
    expect(process.env.VITEST_MAX_WORKERS, name).toBe("1");
    expect(mod.default.test?.fileParallelism, name).toBe(false);
    expect(mod.default.test?.maxWorkers, name).toBe(1);
  });

  it("the unit test config does not use it (unit tests keep the runner's limit)", async () => {
    process.env.VITEST_MAX_WORKERS = "4";
    await import("../vitest.config");
    expect(process.env.VITEST_MAX_WORKERS).toBe("4");
  });
});
