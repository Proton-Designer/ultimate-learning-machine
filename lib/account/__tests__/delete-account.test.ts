import { describe, expect, it, vi } from "vitest";
import { DELETE_CONFIRMATION_PHRASE, DELETE_MESSAGES, confirmationMatches, deleteOwnAccount, type AccountServerOps, type DeleteAccountDeps } from "../delete-account";

/** Every step records its name, so the ORDER is part of what is tested. */
const FILES = ["u/a.pdf", "u/b.pdf"];
function setup(overrides: Partial<{ [K in keyof AccountServerOps]: AccountServerOps[K] }> & { verifyPassword?: DeleteAccountDeps["verifyPassword"] } = {}) {
  const calls: string[] = [];
  const step = <T,>(name: string, value: T) => vi.fn(async (..._args: unknown[]) => { calls.push(name); return value; });
  const ops: AccountServerOps = {
    consumeTry: step("consumeTry", { allowed: true } as const),
    listFiles: step("listFiles", FILES),
    purge: step("purge", undefined),
    isGone: step("isGone", true),
    removeFiles: step("removeFiles", { remaining: 0 }),
    forgetTries: step("forgetTries", undefined),
  };
  const deps: DeleteAccountDeps = {
    verifyPassword: overrides.verifyPassword ?? vi.fn(async () => { calls.push("verifyPassword"); return true; }),
    ops: { ...ops, ...Object.fromEntries(Object.entries(overrides).filter(([k]) => k in ops)) } as AccountServerOps,
    log: () => {},
  };
  return { calls, deps, ops };
}

const PERSON = { email: "a@example.test" };
const GOOD = { password: "correct horse battery", confirmation: DELETE_CONFIRMATION_PHRASE };

describe("the order of the steps", () => {
  it("runs tries, password, listing, purge, confirmation, files, in exactly this order, and reports success", async () => {
    const { calls, deps } = setup();
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: true, filesLeft: 0 });
    expect(calls).toEqual(["consumeTry", "verifyPassword", "listFiles", "purge", "isGone", "removeFiles", "forgetTries"]);
  });

  it("THE LIST GOES INTO THE PURGE: the files that were listed are handed to the purge, which queues them in its own transaction; nothing else writes them", async () => {
    const { deps } = setup();
    await deleteOwnAccount(PERSON, GOOD, deps);
    expect(deps.ops.purge).toHaveBeenCalledTimes(1);
    expect(deps.ops.purge).toHaveBeenCalledWith(FILES);
    // the interface has no step that saves a list or stops jobs: before the purge the ops only READ (consumeTry counts a try, listFiles reads)
    expect(Object.keys(deps.ops).sort()).toEqual(["consumeTry", "forgetTries", "isGone", "listFiles", "purge", "removeFiles"]);
  });

  it("files are removed only after the purge and the confirmation that the account is gone", async () => {
    const { calls, deps } = setup();
    await deleteOwnAccount(PERSON, GOOD, deps);
    expect(calls.indexOf("purge")).toBeLessThan(calls.indexOf("isGone"));
    expect(calls.indexOf("isGone")).toBeLessThan(calls.indexOf("removeFiles"));
  });

  it("the password is checked before anything is listed or purged", async () => {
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
  it("the auth service cannot be asked: nothing is listed or purged", async () => {
    const { deps } = setup({ verifyPassword: vi.fn(async () => { throw new Error("auth down"); }) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.passwordCheckDown });
    expect(deps.ops.listFiles).not.toHaveBeenCalled();
    expect(deps.ops.purge).not.toHaveBeenCalled();
  });

  it("the files cannot be listed: the account is NOT purged, nothing is removed, and the message says nothing was changed", async () => {
    const { deps } = setup({ listFiles: vi.fn(async () => { throw new Error("storage down"); }) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.listFailed });
    expect(deps.ops.purge).not.toHaveBeenCalled();
    expect(deps.ops.removeFiles).not.toHaveBeenCalled();
    expect(deps.ops.forgetTries).not.toHaveBeenCalled();
  });

  it("the purge fails and the account still exists: a clear message, no success, NO file removed, and the same call can be made again", async () => {
    let attempt = 0;
    const { calls, deps } = setup({ purge: vi.fn(async () => { attempt += 1; calls.push("purge"); if (attempt === 1) throw new Error("rolled back"); }), isGone: vi.fn(async () => attempt > 1) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.purgeFailed });
    expect(deps.ops.removeFiles).not.toHaveBeenCalled();
    expect(deps.ops.forgetTries).not.toHaveBeenCalled();
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: true, filesLeft: 0 });
    expect(calls.filter((c) => c === "listFiles")).toHaveLength(2); // listing is a read: safe to run twice
  });

  it("the purge call reports an error but the account IS gone (the answer was lost after the commit): success, and the files still go", async () => {
    const { deps } = setup({ purge: vi.fn(async () => { throw new Error("connection reset"); }), isGone: vi.fn(async () => true) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: true, filesLeft: 0 });
    expect(deps.ops.removeFiles).toHaveBeenCalledTimes(1);
  });

  it("the purge reports an error and the auth service cannot say: not confirmed, nothing claimed either way, no file removed", async () => {
    const { deps } = setup({ purge: vi.fn(async () => { throw new Error("connection reset"); }), isGone: vi.fn(async () => { throw new Error("unknown"); }) });
    expect(await deleteOwnAccount(PERSON, GOOD, deps)).toEqual({ ok: false, message: DELETE_MESSAGES.notConfirmed });
    expect(deps.ops.removeFiles).not.toHaveBeenCalled();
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
