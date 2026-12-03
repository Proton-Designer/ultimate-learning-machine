import { describe, expect, it, vi } from "vitest";
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError, AuthUnknownError } from "@supabase/supabase-js";
import { isServiceUnavailable, ServiceUnavailableError, UNAVAILABLE_DIGEST, verifyClaims } from "../availability";

describe("isServiceUnavailable: only 'the service did not answer' counts, never 'the session is bad'", () => {
  it.each([
    ["a network failure inside the auth client", new AuthRetryableFetchError("fetch failed", 0)],
    ["a 503 from the auth service", new AuthRetryableFetchError("down", 503)],
    ["a 500 from the auth service (database down)", new AuthApiError("unexpected failure", 500, "unexpected_failure")],
    ["a retryable fetch error that carries no status at all", Object.assign(new Error("x"), { name: "AuthRetryableFetchError" })],
    ["a 502", new AuthApiError("bad gateway", 502, undefined)],
    ["an unreadable answer from the auth service", new AuthUnknownError("<html>", new Error("x"))],
    ["a fetch TypeError", Object.assign(new TypeError("fetch failed"), {})],
    ["a timeout", Object.assign(new Error("The operation timed out"), { name: "TimeoutError" })],
    ["an abort", Object.assign(new Error("aborted"), { name: "AbortError" })],
  ])("is unavailable: %s", (_name, error) => {
    expect(isServiceUnavailable(error)).toBe(true);
  });

  it.each([
    ["no session", new AuthSessionMissingError()],
    ["an invalid token (400)", new AuthApiError("invalid JWT", 400, "bad_jwt")],
    ["an expired or revoked session (401)", new AuthApiError("expired", 401, "session_expired")],
    ["a refresh token that is not found (400)", new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found")],
    ["a plain message with no status", { message: "bad jwt" }],
    ["nothing", null],
    ["a string", "boom"],
  ])("is NOT unavailable: %s", (_name, error) => {
    expect(isServiceUnavailable(error)).toBe(false);
  });
});

describe("verifyClaims", () => {
  const auth = (result: unknown | (() => never)) => ({
    getClaims: vi.fn(async () => {
      if (typeof result === "function") return (result as () => never)();
      return result as never;
    }),
  });

  it("returns the person for verified claims", async () => {
    expect(await verifyClaims(auth({ data: { claims: { sub: "u1", email: "a@b.co" } }, error: null }))).toEqual({ kind: "user", claims: { sub: "u1", email: "a@b.co" } });
  });

  it.each([
    ["no data", { data: null, error: null }],
    ["empty claims", { data: { claims: {} }, error: null }],
    ["empty sub", { data: { claims: { sub: "" } }, error: null }],
    ["a numeric sub", { data: { claims: { sub: 7 } }, error: null }],
    ["a bad token", { data: null, error: new AuthApiError("invalid JWT", 400, "bad_jwt") }],
    ["a plain error object", { data: null, error: { message: "bad jwt" } }],
    ["a missing session", { data: null, error: new AuthSessionMissingError() }],
    // Fail closed: an error is never 'a user', even when data came back too.
    ["data AND a bad-session error", { data: { claims: { sub: "u1" } }, error: new AuthApiError("expired", 401, "session_expired") }],
  ])("is signed out for %s", async (_n, result) => {
    expect(await verifyClaims(auth(result))).toEqual({ kind: "signed_out" });
  });

  it.each([
    ["a network failure", { data: null, error: new AuthRetryableFetchError("fetch failed", 0) }],
    ["a 500", { data: null, error: new AuthApiError("db down", 500, "unexpected_failure") }],
    // Fail closed: an outage error is never 'a user' either, even when claims came back with it.
    ["a failure that still carries data", { data: { claims: { sub: "u1" } }, error: new AuthRetryableFetchError("x", 0) }],
  ])("is unavailable (not signed out, not a user) for %s", async (_n, result) => {
    expect(await verifyClaims(auth(result))).toEqual({ kind: "unavailable" });
  });

  it("is unavailable when the call throws a network error", async () => {
    expect(await verifyClaims(auth(() => { throw new TypeError("fetch failed"); }))).toEqual({ kind: "unavailable" });
  });

  it("rethrows a bug (not a network failure) instead of calling it 'signed out' or 'down'", async () => {
    await expect(verifyClaims(auth(() => { throw new RangeError("a real bug"); }))).rejects.toThrow("a real bug");
  });
});

describe("ServiceUnavailableError", () => {
  it("carries the fixed digest the error screen recognises, and no internal detail", () => {
    const e = new ServiceUnavailableError();
    expect(e).toBeInstanceOf(Error);
    expect(e.digest).toBe(UNAVAILABLE_DIGEST);
    expect(e.message).not.toMatch(/supabase|postgres|fetch/i);
  });
});
