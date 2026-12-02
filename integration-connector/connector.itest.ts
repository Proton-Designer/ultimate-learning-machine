/**
 * The connector's sign-in part on a LOCAL throwaway database (scripts/test-connector-login.sh), as two different people.
 *
 * REAL: the database (the first database file: tables, row rules, the live-token-cap trigger, the refresh-grant function with its
 * lock, the rate-limit functions, the deletion cascades), PostgREST, and the app's own code (lib/mcp/oauth.ts, tokens.ts,
 * auth-failure-limit.ts, session.ts). The session of each person is minted by the app's OWN `mintSessionJwt`, so the signing
 * (HS256, issuer, role, audience) is accepted by a real PostgREST too. FAKE: nothing, except that no auth service runs (the
 * "is this person still active" check is a unit-tested module that needs the auth service's admin API).
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { signJwt } from "../integration/fake-services";

const CONTAINER = process.env.ULM_CN_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_CN_REST_PORT ?? 0);
const SECRET = process.env.ULM_CN_JWT_SECRET ?? "";
const A = "aaaaaaaa-4444-0000-0000-00000000000a";
const B = "bbbbbbbb-4444-0000-0000-00000000000b";
const C = "cccccccc-4444-0000-0000-00000000000c";
const CHALLENGE_VERIFIER = "a-code-verifier-that-is-long-enough-0123456789-0123456789";
const CHALLENGE = createHash("sha256").update(CHALLENGE_VERIFIER).digest("base64url");
const REDIRECT = "https://app.example.com/cb";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
}
const count = (sql: string) => Number(psql(sql));
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
/** The database's own error text for a statement that should be refused ("(not refused)" when it went through). */
function sqlError(sql: string): string {
  try {
    psql(sql);
    return "(not refused)";
  } catch (e) {
    return String((e as { stderr?: unknown }).stderr ?? (e as Error).message);
  }
}

const rest = (jwt: string) => new PostgrestClient(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${jwt}` } }) as unknown as SupabaseClient;
let service: SupabaseClient;
let dbA: SupabaseClient;
let dbB: SupabaseClient;
/** The same two people's OWN browser sessions (no connector claim): what the sign-in page and the settings screen use. dbA/dbB are the connector's sessions (minted by the app, with the claim). */
let pA: SupabaseClient;
let pB: SupabaseClient;

let oauth: typeof import("@/lib/mcp/oauth");
let tokens: typeof import("@/lib/mcp/tokens");
let failure: typeof import("@/lib/mcp/auth-failure-limit");
let clientId = "";

async function newClient(): Promise<string> {
  const r = await oauth.registerOAuthClient(service, { redirect_uris: [REDIRECT], client_name: "Claude" });
  if (!r.ok) throw new Error(r.message);
  return r.client.client_id;
}
async function mintCodeFor(db: SupabaseClient, userId: string, id = clientId): Promise<string> {
  const r = await oauth.mintAuthorizationCode(db, { clientId: id, userId, redirectUri: REDIRECT, codeChallenge: CHALLENGE, codeChallengeMethod: "S256", scopes: ["read", "write"] });
  if (!r.ok) throw new Error(r.message);
  return r.code;
}
async function issuePair(userId: string, id = clientId) {
  const minted = await tokens.createAccessToken(service, userId, "OAuth: Claude", ["read", "write"], { clientKind: "mcp_oauth", expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
  if (!minted.ok || !minted.token || !minted.status) throw new Error(minted.message);
  const rt = await oauth.mintRefreshToken(service, { accessTokenId: minted.status.id, clientId: id, userId });
  if (!rt.ok) throw new Error(rt.message);
  return { access: minted.token, accessId: minted.status.id, refresh: rt.refreshToken };
}
const live = (userId: string) => count(`select count(*) from public.mcp_access_tokens where user_id = '${userId}' and revoked_at is null`);

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-connector-login.sh").not.toBe("");
  Object.assign(process.env, {
    ULM_CONNECTOR_ENABLED: "true",
    SUPABASE_LEGACY_JWT_SECRET: SECRET,
    SUPABASE_SERVICE_ROLE_KEY: "local-only-not-used-by-this-test",
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${PORT}`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-only-public-key",
    API_KEY_ENCRYPTION_SECRET: "local-only-app-secret-for-the-connector-test-0123456789",
    ULM_PUBLIC_URL: "https://ulm.example.com",
  });
  oauth = await import("@/lib/mcp/oauth");
  tokens = await import("@/lib/mcp/tokens");
  failure = await import("@/lib/mcp/auth-failure-limit");
  const { mintSessionJwt } = await import("@/lib/mcp/session");
  psql(`insert into auth.users (id, aud, role, email) values ('${A}', 'authenticated', 'authenticated', 'ca@test.invalid'), ('${B}', 'authenticated', 'authenticated', 'cb@test.invalid'), ('${C}', 'authenticated', 'authenticated', 'cc@test.invalid')`);
  service = rest(signJwt(SECRET, { role: "service_role" }));
  dbA = rest(await mintSessionJwt(A));
  dbB = rest(await mintSessionJwt(B));
  pA = rest(signJwt(SECRET, { sub: A, role: "authenticated" }));
  pB = rest(signJwt(SECRET, { sub: B, role: "authenticated" }));
  clientId = await newClient();
});
beforeEach(() => {
  // each test issues its own tokens (the person cap is 20); refresh tokens go with them
  if (CONTAINER) psql(`delete from public.mcp_access_tokens where user_id in ('${A}', '${B}', '${C}')`);
});
afterAll(() => {
  if (CONTAINER) psql(`delete from auth.users where id in ('${A}', '${B}', '${C}'); delete from public.mcp_oauth_clients; delete from public.mcp_rate_limit_buckets`);
});

describe("the minted session is accepted by the real database, as one person", () => {
  it("a person's own session reads only their own token rows", async () => {
    const a = await issuePair(A);
    const b = await issuePair(B);
    const seenByA = (await dbA.from("mcp_access_tokens").select("id")).data as { id: string }[];
    expect(seenByA.map((r) => r.id)).toContain(a.accessId);
    expect(seenByA.map((r) => r.id)).not.toContain(b.accessId);
    const seenByB = (await dbB.from("mcp_access_tokens").select("id")).data as { id: string }[];
    expect(seenByB.map((r) => r.id)).toContain(b.accessId);
    expect(seenByB.map((r) => r.id)).not.toContain(a.accessId);
  });

  it("a person cannot revoke or change another person's token (their update reaches no row)", async () => {
    const a = await issuePair(A);
    const { data } = await pB.from("mcp_access_tokens").update({ revoked_at: new Date().toISOString() }).eq("id", a.accessId).select("id");
    expect(data ?? []).toHaveLength(0);
    expect(await tokens.verifyAccessToken(service, a.access)).not.toBeNull();
  });

  it("the server-only functions refuse a signed-in person (refresh grant, rate limits)", async () => {
    const grant = await dbA.rpc("mcp_oauth_refresh_grant", { p_refresh_token_hash: "x", p_new_access_token_hash: "x", p_new_access_token_last4: "x", p_new_refresh_token_hash: "x", p_label: "x", p_expires_at: new Date().toISOString() });
    expect(grant.error?.message ?? "").toMatch(/permission denied/i);
    const limit = await dbA.rpc("mcp_rate_limit_consume", { p_keys: ["k"], p_limits: [1], p_window_seconds: 60 });
    expect(limit.error?.message ?? "").toMatch(/permission denied/i);
  });

  it("the client table has no row rule for people: a signed-in person sees no client row at all", async () => {
    expect(count(`select count(*) from public.mcp_oauth_clients`)).toBeGreaterThan(0);
    expect(((await dbA.from("mcp_oauth_clients").select("client_id")).data ?? []) as unknown[]).toHaveLength(0);
  });
});

describe("registering a client", () => {
  it("stores only the keyed hash of the address, never the address", async () => {
    const r = await oauth.registerOAuthClient(service, { redirect_uris: [REDIRECT] }, { ipHash: oauth.hashRegistrationIp("203.0.113.77") });
    expect(r.ok).toBe(true);
    const stored = psql(`select registration_ip_hash from public.mcp_oauth_clients where registration_ip_hash is not null order by created_at desc limit 1`);
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
    expect(stored).not.toContain("203.0.113.77");
  });

  it("the table itself refuses more than 10 redirect addresses and an empty list", async () => {
    expect(sqlError(`insert into public.mcp_oauth_clients (client_id, redirect_uris) values ('x1', array[]::text[])`)).toMatch(/redirect_uris_check/);
    const eleven = Array.from({ length: 11 }, (_, i) => `'https://a${i}.example.com/cb'`).join(",");
    expect(sqlError(`insert into public.mcp_oauth_clients (client_id, redirect_uris) values ('x2', array[${eleven}])`)).toMatch(/redirect_uris_check/);
  });
});

describe("authorization codes", () => {
  it("a code is stored only as a hash", async () => {
    const code = await mintCodeFor(pA, A);
    expect(count(`select count(*) from public.mcp_oauth_codes where code_hash = '${sha(code)}'`)).toBe(1);
    expect(count(`select count(*) from public.mcp_oauth_codes where code_hash = '${code}'`)).toBe(0);
  });

  it("a code works once: the second use is refused", async () => {
    const code = await mintCodeFor(pA, A);
    const params = { rawCode: code, clientId, redirectUri: REDIRECT, codeVerifier: CHALLENGE_VERIFIER };
    const first = await oauth.consumeAuthorizationCode(service, params);
    expect(first).toMatchObject({ ok: true, userId: A });
    const second = await oauth.consumeAuthorizationCode(service, params);
    expect(second).toMatchObject({ ok: false, error: "invalid_grant" });
  });

  it("five parallel uses of one code: exactly one succeeds (the update itself is the lock)", async () => {
    const code = await mintCodeFor(pA, A);
    const params = { rawCode: code, clientId, redirectUri: REDIRECT, codeVerifier: CHALLENGE_VERIFIER };
    const results = await Promise.all(Array.from({ length: 5 }, () => oauth.consumeAuthorizationCode(service, params)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it("an expired code is refused", async () => {
    const code = await mintCodeFor(pA, A);
    psql(`update public.mcp_oauth_codes set expires_at = now() - interval '1 minute' where code_hash = '${sha(code)}'`);
    expect(await oauth.consumeAuthorizationCode(service, { rawCode: code, clientId, redirectUri: REDIRECT, codeVerifier: CHALLENGE_VERIFIER })).toMatchObject({ ok: false, error: "invalid_grant" });
  });

  it("the lifetime of a new code is the short one", async () => {
    const code = await mintCodeFor(pA, A);
    const seconds = Number(psql(`select extract(epoch from (expires_at - created_at)) from public.mcp_oauth_codes where code_hash = '${sha(code)}'`));
    expect(seconds).toBeGreaterThan(0);
    expect(seconds).toBeLessThanOrEqual(oauth.AUTH_CODE_TTL_SECONDS + 1);
  });

  it.each([
    ["a wrong verifier", { codeVerifier: "not-the-verifier-0123456789-0123456789-0123456789" }],
    ["another redirect address", { redirectUri: "https://app.example.com/cb2" }],
    ["another client", { clientId: "ulm_client_other" }],
  ])("%s is refused, and the code is spent either way", async (_n, override) => {
    const code = await mintCodeFor(pA, A);
    const base = { rawCode: code, clientId, redirectUri: REDIRECT, codeVerifier: CHALLENGE_VERIFIER };
    expect(await oauth.consumeAuthorizationCode(service, { ...base, ...override })).toMatchObject({ ok: false });
    expect(await oauth.consumeAuthorizationCode(service, base)).toMatchObject({ ok: false });
  });

  it("the table accepts only S256 as the challenge method", async () => {
    expect(sqlError(`insert into public.mcp_oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, code_challenge_method, scopes, expires_at) values ('h', '${clientId}', '${A}', 'https://a.example.com/cb', 'c', 'plain', array['read'], now() + interval '1 minute')`)).toMatch(/code_challenge_method_check/);
  });

  it("a person cannot mint a code for someone else (the row rule refuses it)", async () => {
    const r = await oauth.mintAuthorizationCode(pB, { clientId, userId: A, redirectUri: REDIRECT, codeChallenge: CHALLENGE, codeChallengeMethod: "S256", scopes: ["read"] });
    expect(r.ok).toBe(false);
  });
});

describe("tokens", () => {
  it("an access token and a refresh token are stored only as hashes", async () => {
    const t = await issuePair(A);
    expect(count(`select count(*) from public.mcp_access_tokens where token_hash = '${sha(t.access)}'`)).toBe(1);
    expect(count(`select count(*) from public.mcp_oauth_refresh_tokens where token_hash = '${sha(t.refresh)}'`)).toBe(1);
    expect(count(`select count(*) from public.mcp_access_tokens where token_hash = '${t.access}'`)).toBe(0);
    expect(count(`select count(*) from public.mcp_oauth_refresh_tokens where token_hash = '${t.refresh}'`)).toBe(0);
    expect(psql(`select token_last4 from public.mcp_access_tokens where id = '${t.accessId}'`)).toBe(t.access.slice(-4));
  });

  it("an expired token and a revoked token stop working", async () => {
    const t = await issuePair(A);
    expect(await tokens.verifyAccessToken(service, t.access)).not.toBeNull();
    psql(`update public.mcp_access_tokens set created_at = now() - interval '2 hours', expires_at = now() - interval '1 minute' where id = '${t.accessId}'`);
    expect(await tokens.verifyAccessToken(service, t.access)).toBeNull();
    const u = await issuePair(A);
    await tokens.revokeAccessToken(service, A, u.accessId);
    expect(await tokens.verifyAccessToken(service, u.access)).toBeNull();
  });

  it("the database itself caps a person at 20 live tokens (even when the app's own count is skipped)", async () => {
    psql(`delete from public.mcp_access_tokens where user_id = '${C}'`);
    for (let i = 0; i < tokens.MAX_LIVE_TOKENS_PER_USER; i++) {
      psql(`insert into public.mcp_access_tokens (user_id, token_hash, token_last4, scopes) values ('${C}', 'cap-${i}', 'abcd', array['read'])`);
    }
    expect(sqlError(`insert into public.mcp_access_tokens (user_id, token_hash, token_last4, scopes) values ('${C}', 'cap-extra', 'abcd', array['read'])`)).toMatch(/mcp_token_cap/);
    const viaApp = await tokens.createAccessToken(service, C, "one more", ["read"]);
    expect(viaApp.ok).toBe(false);
    psql(`delete from public.mcp_access_tokens where user_id = '${C}'`);
  });

  it("the table refuses a scope outside read, write and jobs, and an empty scope list", async () => {
    expect(sqlError(`insert into public.mcp_access_tokens (user_id, token_hash, token_last4, scopes) values ('${A}', 'bad1', 'abcd', array['kill_list'])`)).toMatch(/scopes_check/);
    expect(sqlError(`insert into public.mcp_access_tokens (user_id, token_hash, token_last4, scopes) values ('${A}', 'bad2', 'abcd', array[]::text[])`)).toMatch(/scopes_check/);
  });
});

describe("the refresh grant, on the real SQL function", () => {
  const grant = (rt: string) => oauth.runRefreshGrant(service, rt, { label: "OAuth: Claude", expiresAt: new Date(Date.now() + 3_600_000).toISOString() });

  it("rotates: new tokens, the old access token dead, the same scopes", async () => {
    const t = await issuePair(A);
    const g = await grant(t.refresh);
    expect(g.outcome).toBe("ok");
    if (g.outcome !== "ok") return;
    expect(g.scopes).toEqual(["read", "write"]);
    expect(await tokens.verifyAccessToken(service, t.access)).toBeNull();
    expect(await tokens.verifyAccessToken(service, g.accessToken)).not.toBeNull();
  });

  it("a replayed refresh token cancels the whole chain, including the newest access token", async () => {
    const t = await issuePair(B);
    const g1 = await grant(t.refresh);
    if (g1.outcome !== "ok") throw new Error("first refresh failed");
    expect(await grant(t.refresh)).toEqual({ outcome: "reuse" });
    expect(await tokens.verifyAccessToken(service, g1.accessToken)).toBeNull();
    expect(await grant(g1.refreshToken)).toEqual({ outcome: "reuse" });
    expect(live(B)).toBe(count(`select count(*) from public.mcp_access_tokens where user_id = '${B}' and revoked_at is null and client_kind <> 'mcp_oauth'`));
  });

  it("a replay by one person's chain does not touch another person's chain on the same client", async () => {
    const a = await issuePair(A);
    const b = await issuePair(B);
    await grant(a.refresh);
    await grant(a.refresh);
    expect(await tokens.verifyAccessToken(service, b.access)).not.toBeNull();
  });

  it("two refreshes with the same token at the same time: exactly one wins, and nothing stays alive after the replay", async () => {
    const t = await issuePair(A);
    const results = await Promise.all([grant(t.refresh), grant(t.refresh)]);
    expect(results.filter((r) => r.outcome === "ok")).toHaveLength(1);
    expect(results.filter((r) => r.outcome === "reuse")).toHaveLength(1);
    const winner = results.find((r) => r.outcome === "ok");
    if (winner && winner.outcome === "ok") expect(await tokens.verifyAccessToken(service, winner.accessToken)).toBeNull();
  });

  it("a refresh token whose access token was revoked gives nothing", async () => {
    const t = await issuePair(A);
    await tokens.revokeAccessToken(service, A, t.accessId);
    expect(await grant(t.refresh)).toEqual({ outcome: "revoked" });
  });

  it("an unknown refresh token is invalid", async () => {
    expect(await grant("ulm_oauthrefresh_never-issued")).toEqual({ outcome: "invalid" });
  });
});

describe("a deleted person loses everything", () => {
  it("deleting the auth user removes their tokens, refresh tokens and codes, and the token stops working; another person's stay", async () => {
    const c = await issuePair(C);
    const code = await mintCodeFor(rest(signJwt(SECRET, { sub: C, role: "authenticated" })), C);
    await tokens.createAccessToken(service, C, "pat", ["read"]);
    expect(await tokens.verifyAccessToken(service, c.access)).not.toBeNull();
    const other = await issuePair(A);
    psql(`delete from auth.users where id = '${C}'`);
    expect(await tokens.verifyAccessToken(service, c.access)).toBeNull();
    expect(count(`select count(*) from public.mcp_access_tokens where user_id = '${C}'`)).toBe(0);
    expect(count(`select count(*) from public.mcp_oauth_refresh_tokens where user_id = '${C}'`)).toBe(0);
    expect(count(`select count(*) from public.mcp_oauth_codes where code_hash = '${sha(code)}'`)).toBe(0);
    expect(await tokens.verifyAccessToken(service, other.access)).not.toBeNull();
    expect(await oauth.consumeAuthorizationCode(service, { rawCode: code, clientId, redirectUri: REDIRECT, codeVerifier: CHALLENGE_VERIFIER })).toMatchObject({ ok: false });
  });
});

describe("failed tries are counted by the real rate-limit function", () => {
  it("the 31st failed try inside a minute from one address is limited; another address is not", async () => {
    const reqFrom = (ip: string) => new Request("https://ulm.example.com/api/mcp/oauth/token", { method: "POST", headers: { "x-forwarded-for": ip } });
    failure.__resetAuthFailureCacheForTests();
    let last: Awaited<ReturnType<typeof failure.noteAuthFailure>> = { limited: false };
    for (let i = 0; i < failure.AUTH_FAILURE_LIMIT; i++) last = await failure.noteAuthFailure(service, reqFrom("198.51.100.1"));
    expect(last.limited).toBe(false);
    const over = await failure.noteAuthFailure(service, reqFrom("198.51.100.1"));
    expect(over.limited).toBe(true);
    failure.__resetAuthFailureCacheForTests();
    expect((await failure.noteAuthFailure(service, reqFrom("198.51.100.2"))).limited).toBe(false);
    expect(count(`select count(*) from public.mcp_rate_limit_buckets where bucket_key like 'authfail:%'`)).toBeGreaterThan(0);
    expect(count(`select count(*) from public.mcp_rate_limit_buckets where bucket_key like '%198.51.100.1%'`)).toBe(0);
  });
});
