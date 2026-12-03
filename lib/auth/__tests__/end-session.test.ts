import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { endSession } from "../end-session";

// The REAL auth client, with a network that fails: a global sign-out then returns an error and keeps the session. (15d point 4)

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = () => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "user-1", email: "a@b.co", aud: "authenticated", role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;

function realClient(fetchImpl: typeof fetch) {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  const client = createClient("http://auth.invalid", "anon-key", {
    auth: { storage, storageKey: "sb-test-auth-token", autoRefreshToken: false, persistSession: true, detectSessionInUrl: false },
    global: { fetch: fetchImpl },
  });
  store.set(
    "sb-test-auth-token",
    JSON.stringify({ access_token: jwt(), refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: "user-1", aud: "authenticated" } }),
  );
  return { client, store };
}
const down = (async () => {
  throw new TypeError("fetch failed");
}) as unknown as typeof fetch;
const up = (async () => new Response(JSON.stringify({}), { status: 204 })) as unknown as typeof fetch;
const status500 = (async () => new Response(JSON.stringify({ code: 500, error_code: "unexpected_failure", msg: "db" }), { status: 500, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;

describe("the plain global sign-out keeps the session when the sign-in service cannot be reached (what the bug was)", () => {
  it("auth-js returns an error and the session is still in the browser", async () => {
    const { client, store } = realClient(down);
    const { error } = await client.auth.signOut();
    expect(error).toBeTruthy();
    expect(store.has("sb-test-auth-token")).toBe(true);
  });
});

describe("endSession", () => {
  it("drops this browser's session when the service cannot be reached", async () => {
    const { client, store } = realClient(down);
    await endSession(client.auth);
    expect(store.has("sb-test-auth-token")).toBe(false);
  });

  it("drops it when the service answers 500", async () => {
    const { client, store } = realClient(status500);
    await endSession(client.auth);
    expect(store.has("sb-test-auth-token")).toBe(false);
  });

  it("a normal sign-out still ends the session", async () => {
    const { client, store } = realClient(up);
    await endSession(client.auth);
    expect(store.has("sb-test-auth-token")).toBe(false);
  });

  it("makes the global call first (other devices are signed out when the service is there) and falls back to local only on an error", async () => {
    const calls: string[] = [];
    await endSession({
      signOut: async (opts?: { scope?: string }) => {
        calls.push(opts?.scope ?? "global");
        return { error: opts?.scope === "local" ? null : ({ message: "down" } as never) };
      },
    } as never);
    expect(calls).toEqual(["global", "local"]);
    const ok: string[] = [];
    await endSession({ signOut: async (opts?: { scope?: string }) => (ok.push(opts?.scope ?? "global"), { error: null }) } as never);
    expect(ok).toEqual(["global"]);
  });

  it("never throws, even when both calls fail", async () => {
    await expect(endSession({ signOut: async () => { throw new TypeError("fetch failed"); } } as never)).resolves.toBeUndefined();
  });
});
