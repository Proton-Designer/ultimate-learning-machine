import { describe, it, expect, vi, beforeEach } from "vitest";

const { made, cookieList } = vi.hoisted(() => ({ made: [] as { opts: Record<string, unknown>; getClaims: ReturnType<typeof vi.fn> }[], cookieList: [{ name: "sb-x-auth-token", value: "cookie-session" }] }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => cookieList, set: () => {} }) }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, opts: Record<string, unknown>) => {
    const getClaims = vi.fn(async (jwt?: string) => ({ data: { claims: { sub: jwt ?? "from-cookie" } }, error: null }));
    const client = { auth: { getClaims } };
    made.push({ opts, getClaims });
    return client;
  },
}));

import { bearerToken, phoneToken, runAsPhone } from "../phone-token";
import { createClient } from "../server";

beforeEach(() => {
  made.length = 0;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
});

describe("bearerToken", () => {
  it("takes only a token-shaped Bearer value", () => {
    expect(bearerToken("Bearer aaa.bbb.ccc")).toBe("aaa.bbb.ccc");
    for (const h of [null, "", "aaa.bbb.ccc", "Bearer", "Bearer aaa.bbb", "Bearer aaa.bbb.ccc.ddd", "bearer aaa.bbb.ccc", "Bearer aaa.b b.ccc", `Bearer a.b.${"c".repeat(9000)}`]) {
      expect(bearerToken(h), String(h)).toBeNull();
    }
  });
});

describe("createClient", () => {
  it("every web request (outside the phone route) reads cookies as before and sends no token", async () => {
    await createClient();
    const { opts } = made[0];
    const cookies = opts.cookies as { getAll: () => unknown };
    expect(cookies.getAll()).toEqual(cookieList);
    expect((opts.global as { headers?: unknown }).headers).toBeUndefined();
    expect(phoneToken()).toBeNull();
  });

  it("inside the phone route: no cookie, every call carries the token, and the sign-in check verifies that token", async () => {
    const client = await runAsPhone("aaa.bbb.ccc", () => createClient());
    const { opts, getClaims } = made[0];
    expect((opts.cookies as { getAll: () => unknown }).getAll()).toEqual([]);
    expect((opts.global as { headers: Record<string, string> }).headers).toEqual({ Authorization: "Bearer aaa.bbb.ccc" });
    await client.auth.getClaims();
    expect(getClaims).toHaveBeenCalledWith("aaa.bbb.ccc", undefined);
  });

  it("two phone requests at once never see each other's token", async () => {
    const [a, b] = await Promise.all([
      runAsPhone("a.a.a", async () => { await new Promise((r) => setTimeout(r, 5)); return phoneToken(); }),
      runAsPhone("b.b.b", async () => phoneToken()),
    ]);
    expect([a, b]).toEqual(["a.a.a", "b.b.b"]);
  });
});
