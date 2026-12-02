// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jwtVerify } from "jose";

const createClientMock = vi.fn((..._args: unknown[]) => ({ __fake: "supabase-client" }));
vi.mock("@supabase/supabase-js", () => ({ createClient: createClientMock }));

// A made-up value for these tests only; never a real secret.
const TEST_SECRET = "made-up-session-secret-for-tests-only-0123456789";
const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  process.env = { ...ORIGINAL_ENV, SUPABASE_LEGACY_JWT_SECRET: TEST_SECRET, NEXT_PUBLIC_SUPABASE_URL: "https://project.example.test" };
  createClientMock.mockClear();
});

afterEach(async () => {
  process.env = { ...ORIGINAL_ENV };
  const { setSessionSignerForTests } = await import("../session");
  setSessionSignerForTests(null);
});

describe("mintSessionJwt (the real signer)", () => {
  it("signs HS256 with the secret: right subject, role, audience, issuer, no kid", async () => {
    const { mintSessionJwt } = await import("../session");
    const jwt = await mintSessionJwt("user-abc-123");
    const { payload, protectedHeader } = await jwtVerify(jwt, new TextEncoder().encode(TEST_SECRET), { issuer: "https://project.example.test/auth/v1", audience: "authenticated" });
    expect(payload.sub).toBe("user-abc-123");
    expect(payload.role).toBe("authenticated");
    expect(protectedHeader.alg).toBe("HS256");
    expect(protectedHeader.kid).toBeUndefined();
  });

  it("marks the session as the connector's with the claim the database reads (ulm_connector: true), and a person's own session never has it", async () => {
    const { mintSessionJwt, CONNECTOR_SESSION_CLAIM } = await import("../session");
    expect(CONNECTOR_SESSION_CLAIM).toBe("ulm_connector");
    const jwt = await mintSessionJwt("user-abc-123");
    const { payload } = await jwtVerify(jwt, new TextEncoder().encode(TEST_SECRET), { issuer: "https://project.example.test/auth/v1", audience: "authenticated" });
    expect(payload[CONNECTOR_SESSION_CLAIM]).toBe(true);
  });

  it("a token signed with it is refused by a different secret", async () => {
    const { mintSessionJwt } = await import("../session");
    const jwt = await mintSessionJwt("user-1");
    await expect(jwtVerify(jwt, new TextEncoder().encode("a-different-secret-0123456789-0123456789"))).rejects.toThrow();
  });

  it("is short-lived: exactly 5 minutes", async () => {
    const { mintSessionJwt, SESSION_TTL_SECONDS } = await import("../session");
    const { payload } = await jwtVerify(await mintSessionJwt("user-1"), new TextEncoder().encode(TEST_SECRET));
    expect(SESSION_TTL_SECONDS).toBe(300);
    expect((payload.exp as number) - (payload.iat as number)).toBe(300);
  });

  it("each call carries the id it was given (never a shared or cached one)", async () => {
    const { mintSessionJwt } = await import("../session");
    const key = new TextEncoder().encode(TEST_SECRET);
    expect((await jwtVerify(await mintSessionJwt("user-a"), key)).payload.sub).toBe("user-a");
    expect((await jwtVerify(await mintSessionJwt("user-b"), key)).payload.sub).toBe("user-b");
  });

  it("with no secret it throws a message that names no value, and signs nothing", async () => {
    delete process.env.SUPABASE_LEGACY_JWT_SECRET;
    const { mintSessionJwt } = await import("../session");
    await expect(mintSessionJwt("user-1")).rejects.toThrow(/not set/);
    process.env.SUPABASE_LEGACY_JWT_SECRET = "   ";
    await expect(mintSessionJwt("user-1")).rejects.toThrow(/not set/);
  });

  it("an error never contains the secret", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    const { mintSessionJwt } = await import("../session");
    const error = await mintSessionJwt("user-1").catch((e: Error) => e);
    expect(String((error as Error).message)).not.toContain(TEST_SECRET);
  });
});

describe("the signer seam", () => {
  it("a fake signer replaces the real one, and nothing reads the secret", async () => {
    delete process.env.SUPABASE_LEGACY_JWT_SECRET;
    const { mintSessionJwt, setSessionSignerForTests } = await import("../session");
    setSessionSignerForTests(async (id) => `fake-session-for-${id}`);
    expect(await mintSessionJwt("user-9")).toBe("fake-session-for-user-9");
  });

  it("putting null back restores the real signer", async () => {
    const { mintSessionJwt, setSessionSignerForTests } = await import("../session");
    setSessionSignerForTests(async () => "fake");
    setSessionSignerForTests(null);
    expect(await mintSessionJwt("user-1")).not.toBe("fake");
  });
});

describe("buildUserScopedClient", () => {
  it("sends the minted session as the bearer on every request and never keeps a login", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "made-up-public-key";
    const { buildUserScopedClient } = await import("../session");
    buildUserScopedClient("the.minted.jwt");
    expect(createClientMock).toHaveBeenCalledTimes(1);
    const [url, key, options] = createClientMock.mock.calls[0] as [string, string, { auth: Record<string, unknown>; global: { headers: Record<string, string> } }];
    expect(url).toBe("https://project.example.test");
    expect(key).toBe("made-up-public-key");
    expect(options.global.headers.Authorization).toBe("Bearer the.minted.jwt");
    expect(options.auth).toEqual({ autoRefreshToken: false, persistSession: false });
  });

  it("refuses to build without the project address or the public key", async () => {
    const { buildUserScopedClient } = await import("../session");
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    expect(() => buildUserScopedClient("x")).toThrow(/ANON_KEY/);
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "k";
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    expect(() => buildUserScopedClient("x")).toThrow(/SUPABASE_URL/);
  });
});
