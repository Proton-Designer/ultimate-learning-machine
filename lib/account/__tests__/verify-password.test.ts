import { beforeEach, describe, expect, it, vi } from "vitest";

// verify-password.ts asks the auth service whether this email + password sign in as THIS person. Everything else about the answer
// matters more than the happy path: a wrong password is "false", but "the auth service could not answer" (rate limit, outage, no network)
// must be a THROW, so the person is told "can't check right now" and not "wrong password"; a different account is false; and the check uses
// only the public key and ends its own session.
const signInWithPassword = vi.fn();
const signOut = vi.fn(async (..._a: unknown[]) => ({ error: null }));
const createClient = vi.fn((..._a: unknown[]) => ({ auth: { signInWithPassword, signOut } }));
vi.mock("@supabase/supabase-js", () => ({ createClient: (...a: unknown[]) => createClient(...a) }));

const { verifyCurrentPassword } = await import("../verify-password");

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const PUBLIC_KEY = "public-key-value";
const SERVER_KEY = "server-key-value-never-used-here";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:9";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = PUBLIC_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVER_KEY;
  signOut.mockResolvedValue({ error: null });
});

describe("the answer", () => {
  it("the right password for this person is true", async () => {
    signInWithPassword.mockResolvedValue({ data: { user: { id: ME } }, error: null });
    expect(await verifyCurrentPassword("a@example.test", "pw", ME)).toBe(true);
    expect(signInWithPassword).toHaveBeenCalledWith({ email: "a@example.test", password: "pw" });
  });

  it("a wrong password is false (the auth service's 'invalid credentials': by its code, or by a 400)", async () => {
    signInWithPassword.mockResolvedValueOnce({ data: { user: null }, error: { status: 400, code: "invalid_credentials", message: "Invalid login credentials" } });
    expect(await verifyCurrentPassword("a@example.test", "bad", ME)).toBe(false);
    signInWithPassword.mockResolvedValueOnce({ data: { user: null }, error: { status: 400, message: "Invalid login credentials" } });
    expect(await verifyCurrentPassword("a@example.test", "bad", ME)).toBe(false);
    signInWithPassword.mockResolvedValueOnce({ data: { user: null }, error: { status: 422, code: "invalid_credentials", message: "x" } });
    expect(await verifyCurrentPassword("a@example.test", "bad", ME)).toBe(false);
  });

  it("WHEN THE AUTH SERVICE CANNOT ANSWER it throws, so the person is NOT told 'wrong password': 429, 500, 503, a network error", async () => {
    for (const error of [
      { status: 429, code: "over_request_rate_limit", message: "Too many requests" },
      { status: 500, message: "boom" },
      { status: 503, message: "unavailable" },
      { status: 0, name: "AuthRetryableFetchError", message: "fetch failed" },
      { message: "fetch failed" },
    ]) {
      signInWithPassword.mockResolvedValueOnce({ data: { user: null }, error });
      await expect(verifyCurrentPassword("a@example.test", "pw", ME)).rejects.toThrow();
    }
    signInWithPassword.mockRejectedValueOnce(new TypeError("network down"));
    await expect(verifyCurrentPassword("a@example.test", "pw", ME)).rejects.toThrow("network down");
  });

  it("a different account signs in with that email and password: false (the id must be the signed-in person's own)", async () => {
    signInWithPassword.mockResolvedValue({ data: { user: { id: OTHER } }, error: null });
    expect(await verifyCurrentPassword("a@example.test", "pw", ME)).toBe(false);
    signInWithPassword.mockResolvedValue({ data: { user: null }, error: null });
    expect(await verifyCurrentPassword("a@example.test", "pw", ME)).toBe(false);
  });
});

describe("what the check leaves behind and uses", () => {
  it("ends its own session on this client after a success, and after a different account too (never leaves a session behind)", async () => {
    signInWithPassword.mockResolvedValue({ data: { user: { id: ME } }, error: null });
    await verifyCurrentPassword("a@example.test", "pw", ME);
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    signOut.mockClear();
    signInWithPassword.mockResolvedValue({ data: { user: { id: OTHER } }, error: null });
    await verifyCurrentPassword("a@example.test", "pw", ME);
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("a failing sign-out does not change the answer", async () => {
    signInWithPassword.mockResolvedValue({ data: { user: { id: ME } }, error: null });
    signOut.mockRejectedValue(new Error("sign out failed"));
    expect(await verifyCurrentPassword("a@example.test", "pw", ME)).toBe(true);
  });

  it("uses the PUBLIC key, never the server key, even when the server key is set", async () => {
    signInWithPassword.mockResolvedValue({ data: { user: { id: ME } }, error: null });
    await verifyCurrentPassword("a@example.test", "pw", ME);
    expect(createClient).toHaveBeenCalledTimes(1);
    const [url, key] = createClient.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:9");
    expect(key).toBe(PUBLIC_KEY);
    expect(JSON.stringify(createClient.mock.calls)).not.toContain(SERVER_KEY);
  });

  it("keeps no session of its own: nothing is stored, nothing is refreshed", async () => {
    signInWithPassword.mockResolvedValue({ data: { user: { id: ME } }, error: null });
    await verifyCurrentPassword("a@example.test", "pw", ME);
    expect(createClient.mock.calls[0]![2]).toMatchObject({ auth: { persistSession: false, autoRefreshToken: false } });
  });

  it("without the auth service's address or public key it throws (it never guesses)", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    await expect(verifyCurrentPassword("a@example.test", "pw", ME)).rejects.toThrow(/not configured/);
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = PUBLIC_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    await expect(verifyCurrentPassword("a@example.test", "pw", ME)).rejects.toThrow(/not configured/);
    expect(signInWithPassword).not.toHaveBeenCalled();
  });
});
