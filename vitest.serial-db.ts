/**
 * The database tests (integration*, connector, delete-account, notifications, promotions) share ONE throwaway database each, so their
 * files must run one at a time. `fileParallelism: false` says so, but Vitest lets the environment variable VITEST_MAX_WORKERS win over it
 * (the job queue sets it for every job): with VITEST_MAX_WORKERS=4 the files overlap and fail each other, and planted mistakes can look
 * "caught" for the wrong reason. `maxWorkers: 1` does not help either. What does work (checked by scripts/check-serial-db-tests.sh) is
 * putting the variable itself back to 1 while the config loads, which is what this does, once, for all five configs.
 *
 * Unit tests are not affected: vitest.config.ts does not use this and keeps whatever limit the runner sets.
 */
export function serialDatabaseTests(): { fileParallelism: false; maxWorkers: 1 } {
  process.env.VITEST_MAX_WORKERS = "1";
  return { fileParallelism: false, maxWorkers: 1 };
}
