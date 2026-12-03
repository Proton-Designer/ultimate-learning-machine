import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isRedirectError, runSave, SAVE_MESSAGES, SAVE_TIMEOUT_MS, SLOW_SAVE_TIMEOUT_MS, signInHref } from "../run-save";
import { UNAVAILABLE_DIGEST } from "@/lib/supabase/availability";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const signedIn = async () => true;
const signedOut = async () => false;
const never = () => new Promise<never>(() => undefined);

describe("runSave: every save ends, in words, in a sensible time", () => {
  it("returns the value of a save that works", async () => {
    expect(await runSave(async () => 42, { isSignedIn: signedIn })).toEqual({ ok: true, value: 42 });
  });

  it("gives up on a save that never answers, after the limit and not before, and says it may not have been saved", async () => {
    const p = runSave(never, { isSignedIn: signedIn });
    let done = false;
    void p.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    const r = await p;
    expect(r).toEqual({ ok: false, failure: "timeout", message: SAVE_MESSAGES.timeout });
    expect(SAVE_MESSAGES.timeout).toMatch(/may not have been saved/);
    expect(SAVE_TIMEOUT_MS).toBeGreaterThanOrEqual(15_000);
    expect(SAVE_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
  });

  it("does NOT cut off a slow save that is still working (it finishes inside the limit)", async () => {
    const p = runSave(() => new Promise<string>((res) => setTimeout(() => res("done"), SAVE_TIMEOUT_MS - 1000)), { isSignedIn: signedIn });
    await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS);
    expect(await p).toEqual({ ok: true, value: "done" });
  });

  it("a slow kind of save (AI work) gets the longer limit, and a caller can switch the limit off (uploads)", async () => {
    const slow = runSave(() => new Promise<string>((res) => setTimeout(() => res("graded"), SAVE_TIMEOUT_MS + 30_000)), { isSignedIn: signedIn, timeoutMs: SLOW_SAVE_TIMEOUT_MS });
    await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 30_000);
    expect(await slow).toEqual({ ok: true, value: "graded" });
    expect(SLOW_SAVE_TIMEOUT_MS).toBeGreaterThan(SAVE_TIMEOUT_MS);

    const upload = runSave(() => new Promise<string>((res) => setTimeout(() => res("uploaded"), 30 * 60_000)), { isSignedIn: signedIn, timeoutMs: null });
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(await upload).toEqual({ ok: true, value: "uploaded" });
  });

  it("tells the caller when a save that timed out finishes after all (so the screen can say Saved)", async () => {
    const onLate = vi.fn();
    let finish: (v: string) => void = () => undefined;
    const p = runSave(() => new Promise<string>((res) => (finish = res)), { isSignedIn: signedIn, onLate });
    await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 1);
    expect((await p).ok).toBe(false);
    expect(onLate).not.toHaveBeenCalled();
    finish("late");
    await vi.advanceTimersByTimeAsync(0);
    expect(onLate).toHaveBeenCalledWith({ ok: true, value: "late" });
  });

  it("a late FAILURE is reported as a failure, and a late result is reported once", async () => {
    const onLate = vi.fn();
    let fail: (e: unknown) => void = () => undefined;
    const p = runSave(() => new Promise<string>((_r, rej) => (fail = rej)), { isSignedIn: signedIn, onLate });
    await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 1);
    await p;
    fail(new Error("x"));
    await vi.advanceTimersByTimeAsync(0);
    expect(onLate).toHaveBeenCalledTimes(1);
    expect(onLate.mock.calls[0][0]).toMatchObject({ ok: false });
  });

  it("a save that fails in time says so plainly, with the caller's own words", async () => {
    const r = await runSave(async () => {
      throw new Error("masked");
    }, { isSignedIn: signedIn, failedMessage: "Couldn't save your settings. Try again." });
    expect(r).toEqual({ ok: false, failure: "failed", message: "Couldn't save your settings. Try again." });
  });

  it("says ULM can't be reached when the server says so (digest), without asking about the session, and mentions it may not have been saved", async () => {
    const isSignedIn = vi.fn(signedOut);
    const r = await runSave(async () => {
      throw Object.assign(new Error("x"), { digest: UNAVAILABLE_DIGEST });
    }, { isSignedIn });
    expect(r).toEqual({ ok: false, failure: "unreachable", message: SAVE_MESSAGES.unreachable });
    expect(SAVE_MESSAGES.unreachable).toMatch(/can't be reached/);
    expect(SAVE_MESSAGES.unreachable).toMatch(/may not have been saved/);
    expect(isSignedIn).not.toHaveBeenCalled();
  });

  it.each([
    ["Next's message for a page that is not an action answer (the proxy's 503 page)", "An unexpected response was received from the server."],
    ["Chrome and Edge, no network", "Failed to fetch"],
    ["Firefox", "NetworkError when attempting to fetch resource."],
    ["Safari", "Load failed"],
  ])("says ULM can't be reached for %s when the person is still signed in", async (_n, message) => {
    const r = await runSave(async () => {
      throw new TypeError(message);
    }, { isSignedIn: signedIn });
    expect(r).toEqual({ ok: false, failure: "unreachable", message: SAVE_MESSAGES.unreachable });
  });

  it("the SAME 'unexpected response' wording from a person whose session is gone (the proxy answered with the sign-in page) is 'signed out', not 'can't be reached' (P13)", async () => {
    const r = await runSave(async () => {
      throw new Error("An unexpected response was received from the server.");
    }, { isSignedIn: signedOut });
    expect(r).toEqual({ ok: false, failure: "signed_out", message: SAVE_MESSAGES.signedOut });
  });

  it("says the person was signed out when the failure comes with no session left (P13)", async () => {
    const r = await runSave(async () => {
      throw new Error("masked");
    }, { isSignedIn: signedOut, failedMessage: "Couldn't save your settings. Try again." });
    expect(r).toEqual({ ok: false, failure: "signed_out", message: SAVE_MESSAGES.signedOut });
    expect(SAVE_MESSAGES.signedOut).toMatch(/signed out/);
  });

  it("does not call a successful save 'signed out', whatever the session check says", async () => {
    expect(await runSave(async () => "ok", { isSignedIn: signedOut })).toEqual({ ok: true, value: "ok" });
  });

  it("a session check that fails or hangs never turns a failure into 'signed out'", async () => {
    const broken = await runSave(async () => {
      throw new Error("x");
    }, { isSignedIn: async () => { throw new Error("no browser client"); }, failedMessage: "F" });
    expect(broken).toMatchObject({ failure: "failed", message: "F" });

    const p = runSave(async () => {
      throw new Error("x");
    }, { isSignedIn: never, failedMessage: "F" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await p).toMatchObject({ failure: "failed", message: "F" });
  });

  it("never rejects", async () => {
    await expect(runSave(() => { throw new Error("sync throw"); }, { isSignedIn: signedIn })).resolves.toMatchObject({ ok: false });
  });
});

describe("runSave options", () => {
  it("lets a caller use its own words for the timeout (for example for a deletion)", async () => {
    const p = runSave(never, { isSignedIn: signedIn, messages: { timeout: "Your account may not have been deleted yet." } });
    await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 1);
    expect(await p).toMatchObject({ failure: "timeout", message: "Your account may not have been deleted yet." });
  });

  it("passes a redirect through instead of calling it a failure", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" });
    await expect(runSave(async () => { throw redirect; }, { isSignedIn: signedOut, passThrough: isRedirectError })).rejects.toBe(redirect);
    expect(isRedirectError(redirect)).toBe(true);
    expect(isRedirectError(new Error("x"))).toBe(false);
    expect(isRedirectError(null)).toBe(false);
  });
});

describe("signInHref", () => {
  it("links to sign-in and brings the person back to where they were", () => {
    expect(signInHref("/settings")).toBe("/login?next=%2Fsettings");
    expect(signInHref("/library?tab=2")).toBe("/login?next=%2Flibrary%3Ftab%3D2");
  });
  it("never carries an outside address or a login loop", () => {
    expect(signInHref("https://evil.example/x")).toBe("/login");
    expect(signInHref("//evil.example")).toBe("/login");
    expect(signInHref("/login")).toBe("/login");
    expect(signInHref("")).toBe("/login");
  });
});
