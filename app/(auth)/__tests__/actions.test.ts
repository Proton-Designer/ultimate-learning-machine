import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_MESSAGES } from "@/lib/auth/messages";

const signInWithPassword = vi.fn();
const signUp = vi.fn();
const resetPasswordForEmail = vi.fn();
const redirectMock = vi.fn((to: string) => {
  throw new Error(`NEXT_REDIRECT:${to}`);
});
const revalidatePathMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { signInWithPassword, signUp, resetPasswordForEmail } }),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirectMock(to) }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePathMock(...a) }));

import { requestPasswordReset, signIn, signUp as signUpAction } from "../actions";

const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};

beforeEach(() => {
  for (const m of [signInWithPassword, signUp, resetPasswordForEmail, redirectMock, revalidatePathMock]) m.mockReset();
  redirectMock.mockImplementation((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  });
});

describe("signIn", () => {
  const ok = { email: "reader@example.com", password: "correct horse" };

  it("goes home and clears cached pages on success", async () => {
    signInWithPassword.mockResolvedValue({ error: null });
    await expect(signIn({}, form(ok))).rejects.toThrow("NEXT_REDIRECT:/home");
    expect(revalidatePathMock).toHaveBeenCalledWith("/", "layout");
    expect(signInWithPassword).toHaveBeenCalledWith({ email: "reader@example.com", password: "correct horse" });
  });

  it("returns to a same-site next path", async () => {
    signInWithPassword.mockResolvedValue({ error: null });
    await expect(signIn({}, form({ ...ok, next: "/books/7?tab=1" }))).rejects.toThrow("NEXT_REDIRECT:/books/7?tab=1");
  });

  it.each(["https://evil.example/x", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/a%0d%0ab"])(
    "never redirects to %s (open redirect)",
    async (next) => {
      signInWithPassword.mockResolvedValue({ error: null });
      await expect(signIn({}, form({ ...ok, next }))).rejects.toThrow("NEXT_REDIRECT:/home");
    },
  );

  it("gives one fixed message for a wrong password, an unknown email and an unconfirmed email", async () => {
    const results = [];
    for (const err of [
      { code: "invalid_credentials", status: 400, message: "Invalid login credentials" },
      { code: "user_not_found", status: 400, message: "User not found" },
      { code: "email_not_confirmed", status: 400, message: "Email not confirmed" },
    ]) {
      signInWithPassword.mockResolvedValue({ error: err });
      results.push(await signIn({}, form(ok)));
    }
    expect(results).toEqual(Array(3).fill({ error: AUTH_MESSAGES.signInFailed, email: "reader@example.com" }));
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("never shows the provider's own error text", async () => {
    signInWithPassword.mockResolvedValue({ error: { code: "x", status: 500, message: "SECRET internal detail" } });
    const r = await signIn({}, form(ok));
    expect(JSON.stringify(r)).not.toContain("SECRET");
  });

  it("says slow down when rate limited", async () => {
    signInWithPassword.mockResolvedValue({ error: { code: "over_request_rate_limit", status: 429, message: "x" } });
    expect(await signIn({}, form(ok))).toEqual({ error: AUTH_MESSAGES.tooManyAttempts, email: "reader@example.com" });
  });

  it("does not call the server for a malformed email or empty password", async () => {
    expect(await signIn({}, form({ email: "nope", password: "x" }))).toEqual({ error: AUTH_MESSAGES.signInFailed, email: "nope" });
    expect(await signIn({}, form({ email: "a@b.co", password: "" }))).toEqual({ error: AUTH_MESSAGES.signInFailed, email: "a@b.co" });
    expect(signInWithPassword).not.toHaveBeenCalled();
  });
});

describe("signIn keeps what the person typed, except the password (P2)", () => {
  const ok = { email: "reader@example.com", password: "correct horse" };

  it("hands the email back after a failed try, and never the password", async () => {
    for (const err of [
      { code: "invalid_credentials", status: 400, message: "Invalid login credentials" },
      { code: "over_request_rate_limit", status: 429, message: "x" },
      { code: "unexpected_failure", status: 500, message: "SECRET" },
    ]) {
      signInWithPassword.mockResolvedValue({ error: err });
      const r = await signIn({}, form(ok));
      expect(r.email).toBe("reader@example.com");
      expect(JSON.stringify(r)).not.toContain("correct horse");
      expect(Object.keys(r).sort()).toEqual(["email", "error"]);
    }
  });

  it("keeps the address as typed (case and spaces are the form's business, not ours), but never more than an address can be long", async () => {
    signInWithPassword.mockResolvedValue({ error: { code: "invalid_credentials", status: 400, message: "x" } });
    expect((await signIn({}, form({ email: "Reader@Example.com", password: "pw" }))).email).toBe("Reader@Example.com");
    const huge = "a".repeat(5000);
    expect((await signIn({}, form({ email: huge, password: "pw" }))).email!.length).toBeLessThanOrEqual(320);
  });

  it("says the service can't be reached when the auth service is down, not 'check your password'", async () => {
    for (const err of [
      { name: "AuthRetryableFetchError", status: 0, message: "fetch failed" },
      { name: "AuthApiError", code: "unexpected_failure", status: 500, message: "db" },
      { name: "AuthRetryableFetchError", status: 503, message: "x" },
    ]) {
      signInWithPassword.mockResolvedValue({ error: err });
      const r = await signIn({}, form(ok));
      expect(r.error).toBe(AUTH_MESSAGES.unavailable);
      expect(r.email).toBe("reader@example.com");
    }
    signInWithPassword.mockRejectedValue(new TypeError("fetch failed"));
    expect((await signIn({}, form(ok))).error).toBe(AUTH_MESSAGES.unavailable);
  });

  it("does not sign anyone in when the service is down (no redirect)", async () => {
    signInWithPassword.mockResolvedValue({ error: { name: "AuthRetryableFetchError", status: 0, message: "x" } });
    await signIn({}, form(ok));
    expect(redirectMock).not.toHaveBeenCalled();
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });
});

describe("sign-up and password reset when the service cannot be reached (15d point 10)", () => {
  const outageErrors = [
    { name: "AuthRetryableFetchError", status: 0, message: "fetch failed" },
    { name: "AuthApiError", code: "unexpected_failure", status: 500, message: "db" },
  ];

  it("signUp says 'can't be reached' (not 'we couldn't create your account'), keeps the email, never the password", async () => {
    for (const error of outageErrors) {
      signUp.mockResolvedValue({ data: {}, error });
      const r = await signUpAction({}, form({ email: "New@Example.com", password: "long enough pw", confirmPassword: "long enough pw" }));
      expect(r.error).toBe(AUTH_MESSAGES.unavailable);
      expect(r.email).toBe("New@Example.com");
      expect(JSON.stringify(r)).not.toContain("long enough pw");
    }
    signUp.mockRejectedValue(new TypeError("fetch failed"));
    expect((await signUpAction({}, form({ email: "a@b.co", password: "long enough pw", confirmPassword: "long enough pw" }))).error).toBe(AUTH_MESSAGES.unavailable);
  });

  it("signUp's other failures still map as before (an outage is told apart only by its own signals)", async () => {
    signUp.mockResolvedValue({ data: {}, error: { code: "weak_password", status: 422, message: "weak" } });
    expect((await signUpAction({}, form({ email: "a@b.co", password: "long enough pw", confirmPassword: "long enough pw" }))).error).toBe("Choose a stronger password.");
  });

  it("password reset says 'can't be reached' in an outage (the answer depends on the service, never on whether the email has an account)", async () => {
    for (const error of outageErrors) {
      resetPasswordForEmail.mockResolvedValue({ data: null, error });
      expect(await requestPasswordReset({}, form({ email: "a@b.co" }))).toMatchObject({ error: AUTH_MESSAGES.unavailable, email: "a@b.co" });
    }
    resetPasswordForEmail.mockRejectedValue(new TypeError("fetch failed"));
    expect((await requestPasswordReset({}, form({ email: "a@b.co" }))).error).toBe(AUTH_MESSAGES.unavailable);
  });

  it("password reset still gives the same answer for every account situation when the service works", async () => {
    resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
    const ok = await requestPasswordReset({}, form({ email: "a@b.co" }));
    resetPasswordForEmail.mockResolvedValue({ data: null, error: { code: "user_not_found", status: 404, message: "no such user" } });
    expect(await requestPasswordReset({}, form({ email: "nobody@b.co" }))).toEqual(ok);
    resetPasswordForEmail.mockResolvedValue({ data: null, error: { code: "over_email_send_rate_limit", status: 429, message: "x" } });
    expect(await requestPasswordReset({}, form({ email: "a@b.co" }))).toEqual(ok);
  });
});

describe("signUp", () => {
  const ok = { email: "New@Example.com", password: "long enough pw", confirmPassword: "long enough pw" };

  it("asks to check email when there is no session yet", async () => {
    signUp.mockResolvedValue({ data: { session: null, user: { id: "u" } }, error: null });
    expect(await signUpAction({}, form(ok))).toEqual({ message: AUTH_MESSAGES.signUpCheckEmail });
    expect(signUp).toHaveBeenCalledWith({ email: "new@example.com", password: "long enough pw" });
  });

  it("answers an existing address exactly like a new one (no account enumeration)", async () => {
    signUp.mockResolvedValue({ data: { session: null, user: null }, error: null });
    const fresh = await signUpAction({}, form(ok));
    signUp.mockResolvedValue({ data: { session: null, user: null }, error: { code: "user_already_exists", status: 422, message: "User already registered" } });
    const existing = await signUpAction({}, form(ok));
    expect(existing).toEqual(fresh);
  });

  it("goes home when the project signs people in at once", async () => {
    signUp.mockResolvedValue({ data: { session: { access_token: "t" } }, error: null });
    await expect(signUpAction({}, form(ok))).rejects.toThrow("NEXT_REDIRECT:/home");
    expect(revalidatePathMock).toHaveBeenCalledWith("/", "layout");
  });

  it("refuses mismatched, short and over-long passwords before calling the server", async () => {
    expect(await signUpAction({}, form({ ...ok, confirmPassword: "different pw 1" }))).toMatchObject({ error: AUTH_MESSAGES.passwordMismatch });
    expect((await signUpAction({}, form({ ...ok, password: "short", confirmPassword: "short" }))).error).toMatch(/at least 8/);
    const long = "a".repeat(73);
    expect((await signUpAction({}, form({ ...ok, password: long, confirmPassword: long }))).error).toMatch(/too long/);
    expect(signUp).not.toHaveBeenCalled();
  });

  it("rejects a bad email before calling the server", async () => {
    expect((await signUpAction({}, form({ ...ok, email: "nope" }))).error).toMatch(/valid email/);
    expect(signUp).not.toHaveBeenCalled();
  });

  it("keeps the email (never a password) when sign-up fails", async () => {
    const mismatch = await signUpAction({}, form({ ...ok, confirmPassword: "different pw 1" }));
    expect(mismatch.email).toBe("New@Example.com");
    signUp.mockResolvedValue({ data: {}, error: { code: "weak_password", status: 422, message: "weak" } });
    const weak = await signUpAction({}, form(ok));
    expect(weak.email).toBe("New@Example.com");
    for (const r of [mismatch, weak]) expect(JSON.stringify(r)).not.toMatch(/long enough pw|different pw/);
  });

  it("maps other failures to fixed texts", async () => {
    signUp.mockResolvedValue({ data: {}, error: { code: "weak_password", status: 422, message: "Password is known to be weak" } });
    expect(await signUpAction({}, form(ok))).toMatchObject({ error: "Choose a stronger password." });
    signUp.mockResolvedValue({ data: {}, error: { code: "unexpected_failure", status: 400, message: "SECRET internal detail" } });
    const r = await signUpAction({}, form(ok));
    expect(r).toMatchObject({ error: AUTH_MESSAGES.signUpFailed });
    signUp.mockResolvedValue({ data: {}, error: { code: "over_request_rate_limit", status: 429, message: "x" } });
    expect(await signUpAction({}, form(ok))).toMatchObject({ error: AUTH_MESSAGES.tooManyAttempts });
  });

  it("13c: when no confirmation email can be sent, says so (not 'too many attempts'), and keeps the email", async () => {
    signUp.mockResolvedValue({ data: {}, error: { code: "over_email_send_rate_limit", status: 429, message: "email rate limit exceeded" } });
    expect(await signUpAction({}, form(ok))).toEqual({ error: "We can't send the confirmation email right now. Try again in an hour.", email: "New@Example.com" });
    expect(AUTH_MESSAGES.emailSendLimit).toBe("We can't send the confirmation email right now. Try again in an hour.");
  });

  it("13c: every OTHER rate limit still says 'too many attempts' (also a 429 without a code)", async () => {
    for (const error of [{ status: 429, message: "x" }, { code: "over_request_rate_limit", status: 429, message: "x" }, { code: "over_sms_send_rate_limit", status: 429, message: "x" }]) {
      signUp.mockResolvedValue({ data: {}, error });
      expect((await signUpAction({}, form(ok))).error, JSON.stringify(error)).toBe(AUTH_MESSAGES.tooManyAttempts);
    }
  });

  it("13c: the email text is about sending, never about an account: it is the same for any address, and no other path says it", async () => {
    signUp.mockResolvedValue({ data: {}, error: { code: "over_email_send_rate_limit", status: 429, message: "x" } });
    const one = await signUpAction({}, form(ok));
    const two = await signUpAction({}, form({ ...ok, email: "someone-else@example.com" }));
    expect(one.error).toBe(two.error);
    expect(AUTH_MESSAGES.emailSendLimit).not.toMatch(/account|exist|register|address/i);
    // sign-in is not changed: it sends no email
    signInWithPassword.mockResolvedValue({ error: { code: "over_email_send_rate_limit", status: 429, message: "x" } });
    expect((await signIn({}, form({ email: "a@b.co", password: "long enough pw" }))).error).toBe(AUTH_MESSAGES.tooManyAttempts);
    // the reset form keeps its one answer
    resetPasswordForEmail.mockResolvedValue({ data: null, error: { code: "over_email_send_rate_limit", status: 429, message: "x" } });
    expect(await requestPasswordReset({}, form({ email: "a@b.co" }))).toEqual({ message: AUTH_MESSAGES.resetRequested });
  });
});

describe("13c: the server log says the error code, and only the code", () => {
  const ok = { email: "secret.person@example.com", password: "long enough pw", confirmPassword: "long enough pw" };
  const logged = () => warn.mock.calls.map((c: unknown[]) => c.map(String).join(" ")).join("\n");
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it("a refused sign-up logs the code; never the email, the password or the provider's message", async () => {
    signUp.mockResolvedValue({ data: {}, error: { code: "over_email_send_rate_limit", status: 429, message: "limit for secret.person@example.com" } });
    await signUpAction({}, form(ok));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(logged()).toContain("over_email_send_rate_limit");
    expect(logged()).not.toMatch(/secret\.person|example\.com|long enough pw|limit for/);
  });
  it("a reset whose send failed logs the code too, and still answers the same", async () => {
    resetPasswordForEmail.mockResolvedValue({ data: null, error: { code: "over_email_send_rate_limit", status: 429, message: "for secret.person@example.com" } });
    expect(await requestPasswordReset({}, form({ email: "secret.person@example.com" }))).toEqual({ message: AUTH_MESSAGES.resetRequested });
    expect(logged()).toContain("over_email_send_rate_limit");
    expect(logged()).not.toMatch(/secret\.person|example\.com/);
  });
  it("a code that is not a plain code (or carries an address) is not copied into the log", async () => {
    for (const code of ["secret.person@example.com", "x".repeat(200), "has space", "", undefined]) {
      warn.mockClear();
      signUp.mockResolvedValue({ data: {}, error: { code, status: 400, message: "m" } });
      await signUpAction({}, form(ok));
      expect(logged(), String(code)).toContain("unknown");
      expect(logged()).not.toMatch(/secret\.person|example\.com|xxxxxxxxxx|has space/);
    }
  });
  it("a successful sign-up or reset logs nothing", async () => {
    signUp.mockResolvedValue({ data: { session: null }, error: null });
    await signUpAction({}, form(ok));
    resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
    await requestPasswordReset({}, form({ email: "a@b.co" }));
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("requestPasswordReset", () => {
  it("gives the same answer whether the send worked, failed or the account does not exist", async () => {
    resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
    const ok = await requestPasswordReset({}, form({ email: "a@b.co" }));
    resetPasswordForEmail.mockResolvedValue({ data: null, error: { code: "user_not_found", status: 404, message: "no such user" } });
    const missing = await requestPasswordReset({}, form({ email: "nobody@b.co" }));
    resetPasswordForEmail.mockRejectedValue(new Error("network"));
    const thrown = await requestPasswordReset({}, form({ email: "a@b.co" })).catch(() => "threw");
    expect(ok).toEqual({ message: AUTH_MESSAGES.resetRequested });
    expect(missing).toEqual(ok);
    expect(thrown).toEqual(ok);
  });

  it("rejects a malformed email without calling the server", async () => {
    expect((await requestPasswordReset({}, form({ email: "nope" }))).error).toMatch(/valid email/);
    expect(resetPasswordForEmail).not.toHaveBeenCalled();
  });
});
