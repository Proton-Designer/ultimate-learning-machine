import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * `testStoredKey` once had a real hole: it resolved a key through a path that fell back to a shared, operator-funded
 * key when the caller had none of their own, and the action has no server-side guard besides the key lookup (the
 * Settings UI only shows its "Test key" button when a key is stored, which is a display choice, not an authorization
 * boundary). These tests exercise the REAL `resolveStoredUserKey` (not mocked) against a fake supabase chain, with
 * `verifyKey` mocked only to observe whether it is ever reached: "no stored key -> verifyKey is never called" must be
 * provably true, not just "the message says no key".
 */

function makeChain(resolvedValue: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq"]) {
    chain[method] = vi.fn(() => chain);
  }
  chain.maybeSingle = vi.fn(async () => resolvedValue);
  chain.upsert = vi.fn(async (..._args: unknown[]) => ({ error: null }));
  chain.delete = vi.fn(() => chain);
  return chain as Record<string, ReturnType<typeof vi.fn>>;
}

// consume_key_check: allowed unless a test says otherwise
const rpcMock = vi.fn(async (..._args: unknown[]): Promise<{ data: unknown; error: unknown }> => ({ data: { allowed: true }, error: null }));
const callOrder: string[] = [];

const verifyKeyMock = vi.fn(async (..._args: unknown[]) => ({ ok: true, content: "ok" }));
vi.mock("@/lib/ai/client", () => ({
  verifyKey: (...args: unknown[]) => {
    callOrder.push("verifyKey");
    return verifyKeyMock(...args);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const alignMock = vi.fn(async (..._args: unknown[]) => {});
vi.mock("@/lib/ai/key-preference", () => ({ alignAiPreferenceWithKeys: (...args: unknown[]) => alignMock(...args) }));

let currentChain: Record<string, ReturnType<typeof vi.fn>>;
const requireUserMock = vi.fn(async () => ({
  supabase: {
    from: vi.fn(() => currentChain),
    rpc: (...args: unknown[]) => {
      callOrder.push("consume_key_check");
      return rpcMock(...args);
    },
  } as unknown as SupabaseClient,
  userId: "user-1",
}));
vi.mock("@/lib/supabase/auth", () => ({
  requireUser: () => requireUserMock(),
}));

const SECRET = "a".repeat(48);

describe("testStoredKey", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rpcMock.mockResolvedValue({ data: { allowed: true }, error: null });
    callOrder.length = 0;
    process.env.API_KEY_ENCRYPTION_SECRET = SECRET;
  });
  afterEach(() => {
    delete process.env.API_KEY_ENCRYPTION_SECRET;
    delete process.env.DEEPSEEK_API_KEY;
  });

  it("THE BUG THIS GUARDS: refuses (no verifyKey call) when the user has no stored key, even though a server key is configured -- the exact bypass shape found 2026-09-13", async () => {
    process.env.DEEPSEEK_API_KEY = "sk-an-operator-key-that-must-never-be-used-here";
    currentChain = makeChain({ data: null, error: null }); // no user_api_keys row
    const { testStoredKey } = await import("../api-key-actions");

    const result = await testStoredKey("deepseek");

    expect(result).toEqual({ ok: false, message: "No key stored for this provider." });
    expect(verifyKeyMock).not.toHaveBeenCalled();
  });

  it("verifies the user's own stored key when one exists, and never touches the server key", async () => {
    process.env.DEEPSEEK_API_KEY = "sk-an-operator-key-that-must-never-be-used-here";
    const { encryptSecret } = await import("@/lib/ai/encryption");
    const rawUserKey = "sk-the-users-own-real-key-12345";
    currentChain = makeChain({ data: { encrypted_key: encryptSecret(rawUserKey) }, error: null });
    const { testStoredKey } = await import("../api-key-actions");

    const result = await testStoredKey("deepseek");

    expect(result).toEqual({ ok: true, message: "Key is working." });
    expect(verifyKeyMock).toHaveBeenCalledTimes(1);
    // verifyKey also gets the resolved catalog model to test against: "deepseek-flash" (the "cheap" default tier, since
    // this call didn't pass modelTier), so key AND model are verified together.
    expect(verifyKeyMock).toHaveBeenCalledWith("deepseek", rawUserKey, "deepseek-flash");
  });

  it("rejects an unknown provider before ever resolving a key", async () => {
    currentChain = makeChain({ data: null, error: null });
    const { testStoredKey } = await import("../api-key-actions");

    const result = await testStoredKey("not-a-real-provider");

    expect(result).toEqual({ ok: false, message: "Unknown provider." });
    expect(verifyKeyMock).not.toHaveBeenCalled();
  });

  it("surfaces verifyKey's own failure message when the user's stored key no longer works", async () => {
    const { encryptSecret } = await import("@/lib/ai/encryption");
    currentChain = makeChain({ data: { encrypted_key: encryptSecret("sk-now-revoked") }, error: null });
    verifyKeyMock.mockResolvedValueOnce({ ok: false, message: "That key was revoked." } as never);
    const { testStoredKey } = await import("../api-key-actions");

    const result = await testStoredKey("deepseek");

    // A verification failure names the model it was tested against, so a retired or mistyped catalog id is
    // distinguishable from a genuinely bad key.
    expect(result).toEqual({ ok: false, message: "That key was revoked. (tested against deepseek-flash)" });
  });

  it("a caller-supplied modelTier changes which model gets verified -- the Settings UI's job once it exists", async () => {
    const { encryptSecret } = await import("@/lib/ai/encryption");
    currentChain = makeChain({ data: { encrypted_key: encryptSecret("sk-a-real-key") }, error: null });
    const { testStoredKey } = await import("../api-key-actions");

    await testStoredKey("deepseek", "capable");

    expect(verifyKeyMock).toHaveBeenCalledWith("deepseek", "sk-a-real-key", "deepseek-v4-pro");
  });
});

const USER_KEY = "sk-the-users-own-real-key-12345";

/** The key travels in a FormData (see saveApiKey): build one the way the Settings form does. */
function keyForm(provider: string, key: string, label?: string, modelTier?: string): FormData {
  const form = new FormData();
  form.set("provider", provider);
  form.set("key", key);
  if (label !== undefined) form.set("label", label);
  if (modelTier !== undefined) form.set("modelTier", modelTier);
  return form;
}

describe("every action checks the session first, before anything else happens", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    callOrder.length = 0;
    process.env.API_KEY_ENCRYPTION_SECRET = SECRET;
    currentChain = makeChain({ data: null, error: null });
  });
  afterEach(() => {
    delete process.env.API_KEY_ENCRYPTION_SECRET;
  });

  it("a signed-out caller cannot cause an outside key check, a stored key or a limiter call", async () => {
    requireUserMock.mockRejectedValue(new Error("not signed in"));
    const { saveApiKey, testStoredKey, removeApiKey, getApiKeyStatuses } = await import("../api-key-actions");
    await expect(saveApiKey(keyForm("deepseek", USER_KEY))).rejects.toThrow("not signed in");
    await expect(testStoredKey("deepseek")).rejects.toThrow("not signed in");
    await expect(removeApiKey("deepseek")).rejects.toThrow("not signed in");
    await expect(getApiKeyStatuses()).rejects.toThrow("not signed in");
    expect(verifyKeyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    expect((currentChain.upsert as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
    requireUserMock.mockImplementation(async () => ({
      supabase: { from: vi.fn(() => currentChain), rpc: (...args: unknown[]) => { callOrder.push("consume_key_check"); return rpcMock(...args); } } as unknown as SupabaseClient,
      userId: "user-1",
    }));
  });
});

describe("the limit on key checks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    callOrder.length = 0;
    rpcMock.mockResolvedValue({ data: { allowed: true }, error: null });
    process.env.API_KEY_ENCRYPTION_SECRET = SECRET;
    currentChain = makeChain({ data: null, error: null });
  });
  afterEach(() => {
    delete process.env.API_KEY_ENCRYPTION_SECRET;
  });

  it("a check is counted BEFORE the outside call is made (saving)", async () => {
    const { saveApiKey } = await import("../api-key-actions");
    await saveApiKey(keyForm("deepseek", USER_KEY));
    expect(callOrder).toEqual(["consume_key_check", "verifyKey"]);
  });

  it("a check is counted BEFORE the outside call is made (testing a stored key)", async () => {
    const { encryptSecret } = await import("@/lib/ai/encryption");
    currentChain = makeChain({ data: { encrypted_key: encryptSecret(USER_KEY) }, error: null });
    const { testStoredKey } = await import("../api-key-actions");
    await testStoredKey("deepseek");
    expect(callOrder).toEqual(["consume_key_check", "verifyKey"]);
  });

  it("past the limit: no outside call, nothing stored, and the person is told when to try again (saving)", async () => {
    rpcMock.mockResolvedValue({ data: { allowed: false, retry_after_seconds: 340 }, error: null });
    const { saveApiKey } = await import("../api-key-actions");
    const result = await saveApiKey(keyForm("deepseek", USER_KEY));
    expect(result).toEqual({ ok: false, message: "Too many key checks. Try again in about 6 minutes." });
    expect(verifyKeyMock).not.toHaveBeenCalled();
    expect(currentChain.upsert).not.toHaveBeenCalled();
  });

  it("past the limit: no outside call (testing a stored key)", async () => {
    const { encryptSecret } = await import("@/lib/ai/encryption");
    currentChain = makeChain({ data: { encrypted_key: encryptSecret(USER_KEY) }, error: null });
    rpcMock.mockResolvedValue({ data: { allowed: false, retry_after_seconds: 30 }, error: null });
    const { testStoredKey } = await import("../api-key-actions");
    const result = await testStoredKey("deepseek");
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Too many key checks/);
    expect(verifyKeyMock).not.toHaveBeenCalled();
  });

  it("FAILS CLOSED: if the limiter cannot be asked (error, nothing back, a throw), the check is refused", async () => {
    const { saveApiKey } = await import("../api-key-actions");
    for (const reply of [{ data: null, error: { message: "function does not exist" } }, { data: null, error: null }, { data: "yes", error: null }]) {
      rpcMock.mockResolvedValueOnce(reply);
      const result = await saveApiKey(keyForm("deepseek", USER_KEY));
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(/paused/i);
    }
    rpcMock.mockRejectedValueOnce(new Error("network"));
    expect((await saveApiKey(keyForm("deepseek", USER_KEY))).ok).toBe(false);
    expect(verifyKeyMock).not.toHaveBeenCalled();
  });

  it("a key that is obviously malformed, an unknown provider or a bogus tier does not use up a try or reach the outside", async () => {
    const { saveApiKey, testStoredKey } = await import("../api-key-actions");
    expect((await saveApiKey(keyForm("deepseek", "short"))).ok).toBe(false);
    expect((await saveApiKey(keyForm("nope", USER_KEY))).message).toBe("Unknown provider.");
    expect((await saveApiKey(keyForm("deepseek", USER_KEY, undefined, "premium"))).message).toBe("Unknown model tier.");
    expect((await testStoredKey("deepseek", "premium" as never)).message).toBe("Unknown model tier.");
    expect(rpcMock).not.toHaveBeenCalled();
    expect(verifyKeyMock).not.toHaveBeenCalled();
  });
});

describe("a saved key is never shown or logged", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    callOrder.length = 0;
    rpcMock.mockResolvedValue({ data: { allowed: true }, error: null });
    process.env.API_KEY_ENCRYPTION_SECRET = SECRET;
    currentChain = makeChain({ data: null, error: null });
  });
  afterEach(() => {
    delete process.env.API_KEY_ENCRYPTION_SECRET;
    vi.restoreAllMocks();
  });

  it("stores it encrypted with only the last four characters in the clear, and the reply carries neither", async () => {
    const { saveApiKey } = await import("../api-key-actions");
    const result = await saveApiKey(keyForm("deepseek", `  ${USER_KEY}  `, "  my key  "));
    expect(result).toEqual({ ok: true, message: "Key saved and verified." });
    const row = (currentChain.upsert as ReturnType<typeof vi.fn>).mock.calls[0]![0] as Record<string, unknown>;
    expect(row.user_id).toBe("user-1");
    expect(row.key_last4).toBe("2345");
    expect(row.label).toBe("my key");
    expect(String(row.encrypted_key)).not.toContain(USER_KEY);
    expect(String(row.encrypted_key)).not.toContain("2345");
    const { decryptSecret } = await import("@/lib/ai/encryption");
    expect(decryptSecret(String(row.encrypted_key))).toBe(USER_KEY);
    expect(JSON.stringify(result)).not.toContain(USER_KEY);
  });

  it("a label is cut to 60 characters", async () => {
    const { saveApiKey } = await import("../api-key-actions");
    await saveApiKey(keyForm("deepseek", USER_KEY, "x".repeat(500)));
    const row = (currentChain.upsert as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { label: string };
    expect(row.label).toHaveLength(60);
  });

  it("a label cut inside an emoji, or holding a NUL, is stored whole", async () => {
    const { saveApiKey } = await import("../api-key-actions");
    await saveApiKey(keyForm("deepseek", USER_KEY, `\u0000${"x".repeat(59)}\u{1F600}tail`));
    const row = (currentChain.upsert as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { label: string };
    expect(row.label).toBe("x".repeat(59));
  });

  it("a provider's error text that echoes the key (whole or masked) is scrubbed before it reaches the person, and nothing is logged", async () => {
    const spies = (["log", "error", "warn", "info"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    verifyKeyMock.mockResolvedValueOnce({ ok: false, message: `Incorrect API key provided: ${USER_KEY}. Also seen as sk-the-users-own****2345.` } as never);
    const { saveApiKey } = await import("../api-key-actions");
    const result = await saveApiKey(keyForm("deepseek", USER_KEY));
    expect(result.ok).toBe(false);
    expect(result.message).not.toContain(USER_KEY);
    expect(result.message).not.toContain("sk-the-users");
    expect(result.message).toContain("(tested against deepseek-flash)");
    for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toContain("the-users-own");
    expect(currentChain.upsert).not.toHaveBeenCalled();
  });

  it("NO console call (log, error, warn, info, debug) holds ANY 8-character piece of the key, on a save, a refused save and a test of a stored key", async () => {
    const spies = (["log", "error", "warn", "info", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const { saveApiKey, testStoredKey } = await import("../api-key-actions");
    const { encryptSecret } = await import("@/lib/ai/encryption");
    await saveApiKey(keyForm("deepseek", USER_KEY)); // success
    verifyKeyMock.mockResolvedValueOnce({ ok: false, message: `bad key ${USER_KEY}` } as never);
    await saveApiKey(keyForm("deepseek", USER_KEY)); // provider refuses
    rpcMock.mockResolvedValueOnce({ data: { allowed: false, retry_after_seconds: 5 }, error: null });
    await saveApiKey(keyForm("deepseek", USER_KEY)); // over the limit
    currentChain = makeChain({ data: { encrypted_key: encryptSecret(USER_KEY) }, error: null });
    verifyKeyMock.mockResolvedValueOnce({ ok: false, message: `401 for ${USER_KEY}` } as never);
    await testStoredKey("deepseek"); // a stored key stops working
    const logged = JSON.stringify(spies.map((s) => s.mock.calls));
    for (let i = 0; i + 8 <= USER_KEY.length; i++) expect(logged, `a console call holds the piece "${USER_KEY.slice(i, i + 8)}" of the key`).not.toContain(USER_KEY.slice(i, i + 8));
  });

  it("the same scrubbing applies when a stored key stops working", async () => {
    const { encryptSecret } = await import("@/lib/ai/encryption");
    currentChain = makeChain({ data: { encrypted_key: encryptSecret(USER_KEY) }, error: null });
    verifyKeyMock.mockResolvedValueOnce({ ok: false, message: `401 for ${USER_KEY}` } as never);
    const { testStoredKey } = await import("../api-key-actions");
    const result = await testStoredKey("deepseek");
    expect(result.message).not.toContain(USER_KEY);
  });

  it("the status list can only express the last four characters, never a key", async () => {
    currentChain = makeChain({ data: null, error: null });
    const eq = vi.fn(async () => ({ data: [{ provider: "deepseek", key_last4: "2345", label: null, created_at: "2026-12-01T00:00:00Z", encrypted_key: "SHOULD-NOT-BE-READ" }], error: null }));
    (currentChain.select as ReturnType<typeof vi.fn>).mockReturnValue({ eq });
    const { getApiKeyStatuses } = await import("../api-key-actions");
    const statuses = await getApiKeyStatuses();
    expect(statuses).toEqual([{ provider: "deepseek", last4: "2345", label: null, addedAt: "2026-12-01T00:00:00Z" }]);
    expect((currentChain.select as ReturnType<typeof vi.fn>).mock.calls[0]![0]).not.toMatch(/encrypted_key/);
  });

  it("takes the key inside a FormData, never as a plain string argument (the dev server prints plain arguments to its log)", async () => {
    const { saveApiKey } = await import("../api-key-actions");
    expect(saveApiKey.length).toBe(1);
    const form = keyForm("deepseek", USER_KEY);
    expect(JSON.stringify(form)).toBe("{}"); // how it is printed
    expect(await saveApiKey(form)).toEqual({ ok: true, message: "Key saved and verified." });
  });

  it("a provider that is not text (a list that prints like a provider, an object, null) is an unknown provider: no delete, no check", async () => {
    const { removeApiKey, testStoredKey } = await import("../api-key-actions");
    currentChain = makeChain({ data: null, error: null });
    for (const bad of [["deepseek"], { toString: () => "deepseek" }, null, undefined, 7]) {
      expect(await removeApiKey(bad as never)).toEqual({ ok: false, message: "Unknown provider." });
      expect(await testStoredKey(bad as never)).toEqual({ ok: false, message: "Unknown provider." });
    }
    expect(currentChain.delete).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    expect(verifyKeyMock).not.toHaveBeenCalled();
  });

  it("removeApiKey deletes only the CALLER's row for that provider: the delete is filtered by user_id AND provider", async () => {
    const { removeApiKey } = await import("../api-key-actions");
    currentChain = makeChain({ data: null, error: null });
    (currentChain as Record<string, unknown>).then = (resolve: (v: unknown) => void) => resolve({ error: null });
    await removeApiKey("deepseek");
    expect(currentChain.delete).toHaveBeenCalledTimes(1);
    expect(currentChain.eq).toHaveBeenCalledWith("user_id", "user-1");
    expect(currentChain.eq).toHaveBeenCalledWith("provider", "deepseek");
  });

  it("a missing, non-text or wrong-typed field reads as empty: nothing is checked or stored", async () => {
    const { saveApiKey } = await import("../api-key-actions");
    expect((await saveApiKey(new FormData())).message).toBe("Unknown provider.");
    const withFile = new FormData();
    withFile.set("provider", "deepseek");
    withFile.set("key", new Blob(["sk-a-key-inside-a-file-0123456789"]), "key.txt");
    expect((await saveApiKey(withFile)).ok).toBe(false);
    expect((await saveApiKey("deepseek" as unknown as FormData)).ok).toBe(false);
    expect(verifyKeyMock).not.toHaveBeenCalled();
    expect(currentChain.upsert).not.toHaveBeenCalled();
  });
});

describe("the chosen AI provider follows the keys", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    callOrder.length = 0;
    rpcMock.mockResolvedValue({ data: { allowed: true }, error: null });
    process.env.API_KEY_ENCRYPTION_SECRET = SECRET;
    currentChain = makeChain({ data: null, error: null });
  });
  afterEach(() => {
    delete process.env.API_KEY_ENCRYPTION_SECRET;
  });

  it("a saved key lines the choice up with the keys (so a person with only an OpenAI key is not told to add a key)", async () => {
    const { saveApiKey } = await import("../api-key-actions");
    await saveApiKey(keyForm("openai", "sk-openai-the-users-own-key-12345"));
    expect(alignMock).toHaveBeenCalledWith(expect.anything(), "user-1");
  });

  it("a removed key does too, but a refused or failed save does not", async () => {
    const { saveApiKey, removeApiKey } = await import("../api-key-actions");
    (currentChain as Record<string, unknown>).then = (resolve: (v: unknown) => void) => resolve({ error: null });
    await removeApiKey("openai");
    expect(alignMock).toHaveBeenCalledTimes(1);
    alignMock.mockClear();
    verifyKeyMock.mockResolvedValueOnce({ ok: false, message: "rejected" } as never);
    await saveApiKey(keyForm("deepseek", USER_KEY));
    rpcMock.mockResolvedValueOnce({ data: { allowed: false, retry_after_seconds: 5 }, error: null });
    await saveApiKey(keyForm("deepseek", USER_KEY));
    expect(alignMock).not.toHaveBeenCalled();
  });
});
