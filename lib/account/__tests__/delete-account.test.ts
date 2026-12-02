import { describe, expect, it, vi } from "vitest";
import { DELETE_CONFIRMATION_PHRASE, DELETE_MESSAGES, confirmationMatches, deleteOwnAccount, type AccountServerOps, type DeleteAccountDeps } from "../delete-account";

/** Every step records its name, so the ORDER is part of what is tested. */
function setup(overrides: Partial<{ [K in keyof AccountServerOps]: AccountServerOps[K] }> & { verifyPassword?: DeleteAccountDeps["verifyPassword"]; endOtherSessions?: DeleteAccountDeps["endOtherSessions"] } = {}) {
  const calls: string[] = [];
  const step = <T,>(name: string, value: T) => vi.fn(async () => { calls.push(name); return value; });
  const ops: AccountServerOps = {
    consumeTry: step("consumeTry", { allowed: true } as const),
    saveCleanupList: step("saveCleanupList", undefined),
    stopOpenJobs: step("stopOpenJobs", undefined),
    purge: step("purge", undefined),
    isGone: step("isGone", true),
    removeFiles: step("removeFiles", { remaining: 0 }),
    forgetTries: step("forgetTries", undefined),
  };
  const deps: DeleteAccountDeps = {
    verifyPassword: overrides.verifyPassword ?? vi.fn(async () => { calls.push("verifyPassword"); return true; }),
    endOtherSessions: overrides.endOtherSessions ?? vi.fn(async () => { calls.push("endOtherSessions"); }),
    ops: { ...ops, ...Object.fromEntries(Object.entries(overrides).filter(([k]) => k in ops)) } as AccountServerOps,
    log: () => {},
  };
  return { calls, deps, ops };
}

const PERSON = { email: "a@example.test" };
const GOOD = { password: "correct horse battery", confirmation: DELETE_CONFIRMATION_PHRASE };

describe("the order of the steps", () => {
  it("runs tries, password, file list, jobs, sessions, purge, confirmation, files, in exactly this order, and reports success", async () => {
    const { calls, deps } = setup();
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: true, filesLeft: 0 });
    expect(calls).toEqual(["consumeTry", "verifyPassword", "saveCleanupList", "stopOpenJobs", "endOtherSessions", "purge", "isGone", "removeFiles", "forgetTries"]);
  });

  it("THE LIST COMES BEFORE THE ACCOUNT GOES: the clean-up list is saved before the purge, and files are removed only after the purge", async () => {
    const { calls, deps } = setup();
    await deleteOwnAccount(PERSON, GOOD, deps);
    expect(calls.indexOf("saveCleanupList")).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf("saveCleanupList")).toBeLessThan(calls.indexOf("purge"));
    expect(calls.indexOf("purge")).toBeLessThan(calls.indexOf("removeFiles"));
  });

  it("the password is checked before anything is saved, stopped or purged", async () => {
    const { calls, deps } = setup({ verifyPassword: vi.fn(async () => false) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.passwordWrong });
    expect(calls).toEqual(["consumeTry"]);
  });
});

describe("what is checked before anything happens", () => {
  it("a wrong or missing confirmation touches nothing, not even the try counter", async () => {
    for (const confirmation of ["", "delete", "DELETE MY ACCOUNT NOW", undefined, null, 5, ["DELETE MY ACCOUNT"]]) {
      const { calls, deps } = setup();
      expect(await deleteOwnAccount(PERSON, { ...GOOD, confirmation }, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.confirmationWrong });
      expect(calls).toEqual([]);
    }
  });

  it("the confirmation ignores capitals and extra spaces, nothing else", () => {
    expect(confirmationMatches("  delete   my account ")).toBe(true);
    expect(confirmationMatches("Delete My Account")).toBe(true);
    expect(confirmationMatches("delete my accounts")).toBe(false);
  });

  it("a missing, non-text or very long password touches nothing", async () => {
    for (const password of ["", undefined, null, 12345678, {}, "x".repeat(1025)]) {
      const { calls, deps } = setup();
      expect(await deleteOwnAccount(PERSON, { ...GOOD, password }, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.passwordMissing });
      expect(calls).toEqual([]);
    }
  });

  it("an account with no email cannot be checked against a password: refused, nothing touched", async () => {
    const { calls, deps } = setup();
    expect(await deleteOwnAccount({ email: null }, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.noEmail });
    expect(calls).toEqual([]);
  });
});

describe("the limit on tries", () => {
  it("a try is counted BEFORE the password is checked; with no tries left the password is never checked", async () => {
    const { calls, deps } = setup({ consumeTry: vi.fn(async () => ({ allowed: false as const, retryAfterSeconds: 300 })) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.tooManyTries });
    expect(calls).toEqual([]);
    expect(deps.verifyPassword).not.toHaveBeenCalled();
  });

  it("FAILS CLOSED: if the counter cannot be reached, nothing is checked or deleted", async () => {
    const { deps } = setup({ consumeTry: vi.fn(async () => { throw new Error("db down"); }) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.limiterDown });
    expect(deps.verifyPassword).not.toHaveBeenCalled();
    expect(deps.ops.purge).not.toHaveBeenCalled();
  });

  it("a wrong password still uses up a try (the try was counted first)", async () => {
    const { deps } = setup({ verifyPassword: vi.fn(async () => false) });
    await deleteOwnAccount(PERSON, GOOD, deps);
    expect(deps.ops.consumeTry).toHaveBeenCalledTimes(1);
  });
});

describe("a step that fails stops there, says so, and is safe to try again", () => {
  it("the auth service cannot be asked: nothing is saved, stopped or purged", async () => {
    const { deps } = setup({ verifyPassword: vi.fn(async () => { throw new Error("auth down"); }) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.passwordCheckDown });
    expect(deps.ops.saveCleanupList).not.toHaveBeenCalled();
    expect(deps.ops.purge).not.toHaveBeenCalled();
  });

  it("the file list cannot be saved: the account is NOT purged and no job is stopped", async () => {
    const { deps } = setup({ saveCleanupList: vi.fn(async () => { throw new Error("storage down"); }) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.listFailed });
    expect(deps.ops.stopOpenJobs).not.toHaveBeenCalled();
    expect(deps.ops.purge).not.toHaveBeenCalled();
    expect(deps.ops.removeFiles).not.toHaveBeenCalled();
  });

  it("jobs cannot be stopped: the account is NOT purged and other sessions are not ended", async () => {
    const { deps } = setup({ stopOpenJobs: vi.fn(async () => { throw new Error("db"); }) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.jobsFailed });
    expect(deps.ops.purge).not.toHaveBeenCalled();
    expect(deps.endOtherSessions).not.toHaveBeenCalled();
  });

  it("the purge fails: a clear message, no success, NO file removed, and the same call can be made again", async () => {
    let attempt = 0;
    const { calls, deps } = setup({ purge: vi.fn(async () => { attempt += 1; calls.push("purge"); if (attempt === 1) throw new Error("rolled back"); }) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.purgeFailed });
    expect(deps.ops.removeFiles).not.toHaveBeenCalled();
    expect(deps.ops.forgetTries).not.toHaveBeenCalled();
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: true, filesLeft: 0 });
    expect(calls.filter((c) => c === "saveCleanupList")).toHaveLength(2); // the list step is safe to run twice (the real one never lists a path twice: tested on a database)
  });

  it("NEVER SUCCESS UNLESS THE ACCOUNT IS REALLY GONE: the purge returned but the auth service still knows the account, or cannot say", async () => {
    for (const isGone of [vi.fn(async () => false), vi.fn(async () => { throw new Error("unknown"); })]) {
      const { deps } = setup({ isGone });
      expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.notConfirmed });
      expect(deps.ops.removeFiles).not.toHaveBeenCalled();
    }
  });

  it("files that could not be removed stay on the list: still a success (the account is gone), with how many are left", async () => {
    const { deps } = setup({ removeFiles: vi.fn(async () => ({ remaining: 3 })) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: true, filesLeft: 3 });
    const unknown = setup({ removeFiles: vi.fn(async () => ({ remaining: null })) });
    expect(await deleteOwnAccount(PERSON, GOOD, unknown.deps)).toEqual({ ok: true, filesLeft: null });
  });

  it("a message never contains the password", async () => {
    const secret = "my-very-secret-pw-12345";
    const logged: string[] = [];
    const { deps } = setup({ verifyPassword: vi.fn(async () => { throw new Error("auth down"); }) });
    deps.log = (m) => logged.push(m);
    const r = await deleteOwnAccount(PERSON, { ...GOOD, password: secret }, deps);
    expect(JSON.stringify(r)).not.toContain(secret);
    expect(logged.join(" ")).not.toContain(secret);
  });
});
