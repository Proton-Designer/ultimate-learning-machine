/**
 * The Settings "Connected AI apps" part of card 14d, on a LOCAL throwaway database (scripts/test-connector-login.sh), as two people.
 *
 * REAL: the database with every migration file, PostgREST, the app's own token and registration code (createAccessToken, registerOAuthClient,
 * mintRefreshToken, runRefreshGrant), and lib/mcp/connections.ts itself. The person's OWN browser session is signed without the connector claim;
 * the server's key is signed as role service_role.
 *
 * What it proves on the real database: the list shows only the person's own live connections with the app's name and website; ending one
 * (or all) revokes the token AND removes the renewal keys, so the app's next renewal is answered "unknown key" and not "ok"; another person's
 * connections are never touched, even when the caller names their id or is a different person's session; a half-done ending is reported as a
 * failure; a connector session itself cannot end connections.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";

// for the real token route at the end of this file: it gets this test's server session, and "is this person still active" (an auth-service
// question; this database has no auth service) is also where a test can act in the middle of an exchange: after the code is marked used,
// before anything is minted
const route = vi.hoisted(() => ({ service: null as unknown, midway: null as null | (() => Promise<void>) }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => route.service, serviceRoleConfigured: () => true }));
vi.mock("@/lib/mcp/active-user", () => ({
  isUserActive: async () => {
    await route.midway?.();
    return true;
  },
}));

const CONTAINER = process.env.ULM_CN_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_CN_REST_PORT ?? 0);
const SECRET = process.env.ULM_CN_JWT_SECRET ?? "";
const A = "aaaaaaaa-9999-0000-0000-00000000000a";
const B = "bbbbbbbb-9999-0000-0000-00000000000b";
const CLAUDE_REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const GPT_REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";
const VERIFIER = "a-code-verifier-that-is-long-enough-0123456789-0123456789";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
}
const count = (sql: string) => Number(psql(sql));
const rest = (jwt: string) => new PostgrestClient(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${jwt}` } }) as unknown as SupabaseClient;

let service: SupabaseClient;
let pA: SupabaseClient; // A's own browser session
let pB: SupabaseClient;
let cA: SupabaseClient; // the connector's session for A (carries the marker)
let oauth: typeof import("@/lib/mcp/oauth");
let tokens: typeof import("@/lib/mcp/tokens");
let conns: typeof import("@/lib/mcp/connections");
let claudeId = "";
let gptId = "";

async function newClient(name: string, redirect: string): Promise<string> {
  const r = await oauth.registerOAuthClient(service, { redirect_uris: [redirect], client_name: name });
  if (!r.ok) throw new Error(r.message);
  return r.client.client_id;
}
async function issuePair(userId: string, clientId: string, scopes: ("read" | "write" | "jobs")[] = ["read"], expiresAt: string | null = new Date(Date.now() + 3_600_000).toISOString()) {
  const minted = await tokens.createAccessToken(service, userId, "OAuth: whatever", scopes, { clientKind: "mcp_oauth", expiresAt });
  if (!minted.ok || !minted.token || !minted.status) throw new Error(minted.message);
  const rt = await oauth.mintRefreshToken(service, { accessTokenId: minted.status.id, clientId, userId });
  if (!rt.ok) throw new Error(rt.message);
  return { access: minted.token, accessId: minted.status.id, refresh: rt.refreshToken };
}
const grant = (rt: string) => oauth.runRefreshGrant(service, rt, { label: "OAuth: Claude", expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
const deps = (person: SupabaseClient, userId: string, withKey = true) => ({ person, service: withKey ? service : null, userId });
const liveTokens = (u: string) => count(`select count(*) from public.mcp_access_tokens where user_id = '${u}' and revoked_at is null`);
const renewalKeys = (u: string) => count(`select count(*) from public.mcp_oauth_refresh_tokens where user_id = '${u}'`);

beforeAll(async () => {
  expect(CONTAINER, "run this through the connector test runner").not.toBe("");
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
  conns = await import("@/lib/mcp/connections");
  const { mintSessionJwt } = await import("@/lib/mcp/session");
  psql(`insert into auth.users (id, aud, role, email) values ('${A}', 'authenticated', 'authenticated', 'cx-a@test.invalid'), ('${B}', 'authenticated', 'authenticated', 'cx-b@test.invalid')`);
  service = rest(signJwt(SECRET, { role: "service_role" }));
  route.service = service;
  pA = rest(signJwt(SECRET, { sub: A, role: "authenticated" }));
  pB = rest(signJwt(SECRET, { sub: B, role: "authenticated" }));
  cA = rest(await mintSessionJwt(A));
  claudeId = await newClient("Claude", CLAUDE_REDIRECT);
  gptId = await newClient("ChatGPT", GPT_REDIRECT);
});
beforeEach(() => {
  if (CONTAINER) psql(`delete from public.mcp_access_tokens where user_id in ('${A}', '${B}'); delete from public.mcp_oauth_codes where user_id in ('${A}', '${B}')`); // renewal keys go with the tokens
});
afterAll(() => {
  if (CONTAINER) psql(`delete from auth.users where id in ('${A}', '${B}')`);
});

describe("the list", () => {
  it("shows the person's own live connections with the app's name and website, and nothing of another person's", async () => {
    const a1 = await issuePair(A, claudeId, ["read"]);
    const a2 = await issuePair(A, gptId, ["read", "jobs"]);
    await issuePair(B, claudeId, ["read", "write"]);
    const r = await conns.listConnections(deps(pA, A));
    expect(r.ok).toBe(true);
    const list = r.ok ? r.connections : [];
    expect(list.map((c) => c.id).sort()).toEqual([a1.accessId, a2.accessId].sort());
    const claude = list.find((c) => c.id === a1.accessId)!;
    expect(claude).toMatchObject({ appName: "Claude", host: "claude.ai", permissions: [expect.stringMatching(/^Read your books/)] });
    const gpt = list.find((c) => c.id === a2.accessId)!;
    expect(gpt).toMatchObject({ appName: "ChatGPT", host: "chatgpt.com" });
    expect(gpt.permissions).toHaveLength(2);
    // B sees B's, only
    const b = await conns.listConnections(deps(pB, B));
    expect(b.ok && b.connections).toHaveLength(1);
    // naming the other person's id with your own session still shows nothing of theirs (the row rule)
    const wrong = await conns.listConnections(deps(pA, B));
    expect(wrong.ok && wrong.connections).toEqual([]);
  });
  it("leaves out an ended connection and an expired one that has no renewal key", async () => {
    const live = await issuePair(A, claudeId);
    const ended = await issuePair(A, claudeId);
    const old = await issuePair(A, gptId, ["read"], new Date(Date.now() + 1_000).toISOString());
    psql(`update public.mcp_access_tokens set revoked_at = now() where id = '${ended.accessId}'`);
    psql(`update public.mcp_access_tokens set expires_at = now() - interval '1 minute', created_at = now() - interval '2 minutes' where id = '${old.accessId}'`);
    // run out AND no unused renewal key: no way back in (with an unused key it is listed as dormant, tested below)
    psql(`delete from public.mcp_oauth_refresh_tokens where access_token_id = '${old.accessId}'`);
    const r = await conns.listConnections(deps(pA, A));
    expect(r.ok && r.connections.map((c) => c.id)).toEqual([live.accessId]);
  });
  it("without the server key the connection is still listed (the website is only a courtesy)", async () => {
    await issuePair(A, claudeId);
    const r = await conns.listConnections(deps(pA, A, false));
    expect(r.ok && r.connections).toHaveLength(1);
    expect(r.ok && r.connections[0]!.host).toBeNull();
  });
});

describe("ending one connection", () => {
  it("revokes the token AND removes its renewal key: the app's next renewal is 'unknown key', never 'ok'", async () => {
    const a1 = await issuePair(A, claudeId);
    const a2 = await issuePair(A, claudeId);
    expect(await tokens.verifyAccessToken(service, a1.access)).not.toBeNull();
    const r = await conns.endConnection(deps(pA, A), a1.accessId);
    expect(r).toMatchObject({ ok: true, ended: 1 });
    expect(await tokens.verifyAccessToken(service, a1.access), "the access token stops working at once").toBeNull();
    expect(count(`select count(*) from public.mcp_oauth_refresh_tokens where access_token_id = '${a1.accessId}'`), "its renewal key row is gone").toBe(0);
    expect(await grant(a1.refresh)).toEqual({ outcome: "invalid" });
    // the person's OTHER connection of the same app is untouched and can still renew
    expect(await tokens.verifyAccessToken(service, a2.access)).not.toBeNull();
    expect(renewalKeys(A)).toBe(1);
    expect((await grant(a2.refresh)).outcome).toBe("ok");
  });
  it("another person's connection cannot be ended by naming its id, with the person's own session or with a wrong id on the right person's session", async () => {
    const b = await issuePair(B, claudeId);
    const asA = await conns.endConnection(deps(pA, A), b.accessId);
    expect(asA).toEqual({ ok: true, ended: 0, message: "That connection was already ended." });
    const asAWithB = await conns.endConnection(deps(pA, B), b.accessId); // even a caller that passes the wrong person's id: the row rules refuse
    expect(asAWithB.ended).toBe(0);
    const asBWithWrongSession = await conns.endConnection(deps(pB, A), (await issuePair(A, claudeId)).accessId);
    expect(asBWithWrongSession.ended).toBe(0);
    expect(liveTokens(B)).toBe(1);
    expect(renewalKeys(B)).toBe(1);
    expect(liveTokens(A)).toBe(1);
    expect(await tokens.verifyAccessToken(service, b.access)).not.toBeNull();
    expect((await grant(b.refresh)).outcome).toBe("ok");
  });
  it("a second ending of the same connection ends nothing and does not fail", async () => {
    const a = await issuePair(A, claudeId);
    await conns.endConnection(deps(pA, A), a.accessId);
    expect(await conns.endConnection(deps(pA, A), a.accessId)).toEqual({ ok: true, ended: 0, message: "That connection was already ended." });
  });
  it("a renewal key used before the ending (an older, already used one) is still met by the reuse protection, not accepted", async () => {
    const a = await issuePair(A, claudeId);
    const g = await grant(a.refresh); // a.refresh is now used
    expect(g.outcome).toBe("ok");
    if (g.outcome !== "ok") return;
    await conns.endConnection(deps(pA, A), g.accessTokenId);
    expect(await tokens.verifyAccessToken(service, g.accessToken)).toBeNull();
    expect(await grant(g.refreshToken)).toEqual({ outcome: "invalid" }); // the current key: removed
    expect((await grant(a.refresh)).outcome, "an old used key is never accepted").not.toBe("ok"); // known: left as it was, answered by the reuse protection
  });
  it("without the server key the app is still cut off, but the result says it was NOT fully ended", async () => {
    const a = await issuePair(A, claudeId);
    const r = await conns.endConnection(deps(pA, A, false), a.accessId);
    expect(r.ok).toBe(false);
    expect(r.ended).toBe(1);
    expect(r.message).toMatch(/cut off, but we could not finish/);
    expect(await tokens.verifyAccessToken(service, a.access)).toBeNull();
    expect((await grant(a.refresh)).outcome, "the revoked token already refuses its renewal key").toBe("revoked");
    expect(renewalKeys(A)).toBe(1); // left behind, and said so
    // trying again with the key finishes the job
    const again = await conns.endConnection(deps(pA, A), a.accessId);
    expect(again).toMatchObject({ ok: true, ended: 0 });
    expect(renewalKeys(A)).toBe(0);
  });
  it("a connector session itself cannot end connections (the connector's own session has no right to the token table)", async () => {
    const a = await issuePair(A, claudeId);
    const r = await conns.endConnection(deps(cA, A), a.accessId);
    expect(r.ended).toBe(0);
    expect(await tokens.verifyAccessToken(service, a.access)).not.toBeNull();
    expect(renewalKeys(A)).toBe(1);
  });
});

describe("ending all", () => {
  it("revokes every live token of the person and removes every renewal key of the person, and touches nobody else", async () => {
    const a1 = await issuePair(A, claudeId);
    const a2 = await issuePair(A, gptId);
    const old = await issuePair(A, claudeId);
    const g = await grant(old.refresh); // an older, used key as well
    expect(g.outcome).toBe("ok");
    const b = await issuePair(B, claudeId);
    const r = await conns.endAllConnections(deps(pA, A));
    expect(r.ok).toBe(true);
    expect(r.ended).toBe(3);
    expect(liveTokens(A)).toBe(0);
    expect(renewalKeys(A)).toBe(0);
    for (const t of [a1, a2]) {
      expect(await tokens.verifyAccessToken(service, t.access)).toBeNull();
      expect(await grant(t.refresh)).toEqual({ outcome: "invalid" });
    }
    expect(await grant(old.refresh)).toEqual({ outcome: "invalid" });
    expect(liveTokens(B)).toBe(1);
    expect(renewalKeys(B)).toBe(1);
    expect(await tokens.verifyAccessToken(service, b.access)).not.toBeNull();
    expect((await grant(b.refresh)).outcome).toBe("ok");
  });
  it("nothing to end is success, even without the server key (a setup with no connector is not a false alarm after a password change)", async () => {
    expect(await conns.endAllConnections(deps(pA, A, false))).toEqual({ ok: true, ended: 0, message: "There was nothing to end." });
  });
  it("without the server key and with renewal keys left it is a FAILURE that says so (a password change must not claim it worked)", async () => {
    const a = await issuePair(A, claudeId);
    const r = await conns.endAllConnections(deps(pA, A, false));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/could not finish clearing/);
    expect(await tokens.verifyAccessToken(service, a.access)).toBeNull(); // cut off all the same
  });
  it("the person's own list is empty afterwards", async () => {
    await issuePair(A, claudeId);
    await conns.endAllConnections(deps(pA, A));
    const r = await conns.listConnections(deps(pA, A));
    expect(r).toEqual({ ok: true, connections: [] });
  });
});

/** An unused sign-in code, minted as the consent screen does it (with the person's own session). */
async function mintCode(db: SupabaseClient, userId: string, clientId: string, redirect: string): Promise<string> {
  const r = await oauth.mintAuthorizationCode(db, { clientId, userId, redirectUri: redirect, codeChallenge: CHALLENGE, codeChallengeMethod: "S256", scopes: ["read"] });
  if (!r.ok) throw new Error(r.message);
  return r.code;
}
const trade = (code: string, clientId: string, redirect: string) => oauth.consumeAuthorizationCode(service, { rawCode: code, clientId, redirectUri: redirect, codeVerifier: VERIFIER });
const makeExpired = (tokenId: string) => psql(`update public.mcp_access_tokens set created_at = now() - interval '40 days', expires_at = now() - interval '10 days' where id = '${tokenId}'`);

describe("a run-out access token with a live renewal key is still a way in: listed, endable, then refused", () => {
  it("is listed as dormant for its person only; ending it removes the key, and the renewal is refused", async () => {
    const a = await issuePair(A, claudeId);
    const b = await issuePair(B, claudeId);
    makeExpired(a.accessId);
    makeExpired(b.accessId);
    const r = await conns.listConnections(deps(pA, A));
    expect(r.ok && r.connections.map((c) => [c.id, c.dormant])).toEqual([[a.accessId, true]]);
    expect(await conns.endConnection(deps(pA, A), a.accessId)).toMatchObject({ ok: true, ended: 1 });
    expect(await grant(a.refresh)).toEqual({ outcome: "invalid" });
    expect(renewalKeys(B)).toBe(1);
    expect((await grant(b.refresh)).outcome, "the other person's run-out connection can still renew").toBe("ok");
  });
  it("before ending it, the app really could come back with it (the reason it must be shown)", async () => {
    const a = await issuePair(A, claudeId);
    makeExpired(a.accessId);
    expect(await tokens.verifyAccessToken(service, a.access)).toBeNull();
    expect((await grant(a.refresh)).outcome).toBe("ok");
  });
  it("a run-out token whose key was already used is not listed", async () => {
    const a = await issuePair(A, claudeId);
    const g = await grant(a.refresh);
    expect(g.outcome).toBe("ok");
    if (g.outcome !== "ok") return;
    makeExpired(g.accessTokenId);
    psql(`update public.mcp_oauth_refresh_tokens set rotated_at = now() where access_token_id = '${g.accessTokenId}'`);
    const r = await conns.listConnections(deps(pA, A));
    expect(r.ok && r.connections).toEqual([]);
  });
});

describe("an unused sign-in code does not survive ending", () => {
  it("end all: the person's code can no longer be traded; another person's still can", async () => {
    const mine = await mintCode(pA, A, claudeId, CLAUDE_REDIRECT);
    const theirs = await mintCode(pB, B, claudeId, CLAUDE_REDIRECT);
    expect(await conns.endAllConnections(deps(pA, A))).toMatchObject({ ok: true });
    expect((await trade(mine, claudeId, CLAUDE_REDIRECT)).ok).toBe(false);
    expect((await trade(theirs, claudeId, CLAUDE_REDIRECT)).ok).toBe(true);
  });
  it("end one: the codes of that app go, the codes of another app stay", async () => {
    const a = await issuePair(A, claudeId);
    const claudeCode = await mintCode(pA, A, claudeId, CLAUDE_REDIRECT);
    const gptCode = await mintCode(pA, A, gptId, GPT_REDIRECT);
    expect(await conns.endConnection(deps(pA, A), a.accessId)).toMatchObject({ ok: true, ended: 1 });
    expect((await trade(claudeCode, claudeId, CLAUDE_REDIRECT)).ok).toBe(false);
    expect((await trade(gptCode, gptId, GPT_REDIRECT)).ok).toBe(true);
  });
  it("without the server key and with an unused code: not ok, and it says so", async () => {
    await mintCode(pA, A, claudeId, CLAUDE_REDIRECT);
    const r = await conns.endAllConnections(deps(pA, A, false));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/could not remove sign-ins .*Press End all again/);
  });
});

const until = async (what: string, ready: () => boolean) => {
  for (let i = 0; i < 200; i++) {
    if (ready()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`never happened: ${what}`);
};

/**
 * Runs the real renewal function for this token and holds its transaction OPEN (row locks taken, nothing committed) for a few seconds, so an
 * ending started meanwhile really runs into it. Resolves to what psql printed once the renewal has committed.
 */
async function renewalHeldOpen(accessId: string): Promise<{ committed: Promise<{ code: number | null; out: string }> }> {
  const used = psql(`select token_hash from public.mcp_oauth_refresh_tokens where access_token_id = '${accessId}'`);
  const fresh = (s: string) => createHash("sha256").update(`${s}:${accessId}`).digest("hex");
  const sql = `begin; select public.mcp_oauth_refresh_grant('${used}', '${fresh("access")}', 'abcd', '${fresh("refresh")}', 'OAuth: held', now() + interval '1 hour'); select pg_sleep(3); commit;`;
  const child = spawn("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql]);
  let out = "";
  child.stdout.on("data", (d) => (out += String(d)));
  child.stderr.on("data", (d) => (out += String(d)));
  const committed = new Promise<{ code: number | null; out: string }>((resolve) => child.on("close", (code) => resolve({ code, out })));
  await until("the renewal is open and waiting", () => count(`select count(*) from pg_stat_activity where wait_event = 'PgSleep' and query like '%mcp_oauth_refresh_grant%'`) === 1);
  return { committed };
}

describe("a renewal around the ending leaves nothing alive", () => {
  it.each(["all", "one"] as const)("a renewal that is OPEN when the ending (end %s) starts: the ending waits for it, then ends its new token too", async (kind) => {
    const a = await issuePair(A, claudeId);
    const held = await renewalHeldOpen(a.accessId);
    const ending = kind === "all" ? conns.endAllConnections(deps(pA, A)) : conns.endConnection(deps(pA, A), a.accessId);
    await until("the ending is waiting for the renewal's lock", () => count(`select count(*) from pg_stat_activity where wait_event_type = 'Lock'`) >= 1);
    const r = await ending;
    const renewal = await held.committed;
    expect(renewal.code, renewal.out).toBe(0);
    expect(renewal.out, "the renewal itself succeeded, so there was a new token to catch").toContain('"outcome": "ok"');
    expect(r.ok, r.message).toBe(true);
    expect(count(`select count(*) from public.mcp_access_tokens where user_id = '${A}'`), "the old token and the new one exist").toBe(2);
    expect(liveTokens(A)).toBe(0);
    expect(renewalKeys(A)).toBe(0);
  });

  it("a renewal that happened since the screen was drawn: ending the OLD id ends the new token and its key (the real renewal step)", async () => {
    const a = await issuePair(A, claudeId);
    const other = await issuePair(A, claudeId);
    const g1 = await grant(a.refresh);
    expect(g1.outcome).toBe("ok");
    if (g1.outcome !== "ok") return;
    const g2 = await grant(g1.refreshToken);
    expect(g2.outcome).toBe("ok");
    if (g2.outcome !== "ok") return;
    expect(await conns.endConnection(deps(pA, A), a.accessId)).toMatchObject({ ok: true, ended: 1 });
    expect(await tokens.verifyAccessToken(service, g2.accessToken), "the newest token is ended").toBeNull();
    expect(await grant(g2.refreshToken)).toEqual({ outcome: "invalid" });
    expect(await tokens.verifyAccessToken(service, other.access), "the other connection of the same app is untouched").not.toBeNull();
    expect((await grant(other.refresh)).outcome).toBe("ok");
  });
  it.each(["all", "one"] as const)("renewal and ending AT THE SAME TIME (end %s), many times: nothing of it can ever be used again", async (kind) => {
    for (let i = 0; i < 15; i++) {
      psql(`delete from public.mcp_access_tokens where user_id = '${A}'`);
      const a = await issuePair(A, claudeId);
      const [g, r] = await Promise.all([
        grant(a.refresh),
        kind === "all" ? conns.endAllConnections(deps(pA, A)) : conns.endConnection(deps(pA, A), a.accessId),
      ]);
      expect(r.ok, `round ${i}: ${r.message}`).toBe(true);
      expect(liveTokens(A), `round ${i}: a token is still live after ${g.outcome}`).toBe(0);
      expect(renewalKeys(A), `round ${i}: a renewal key is left`).toBe(0);
      if (g.outcome === "ok") {
        expect(await tokens.verifyAccessToken(service, g.accessToken), `round ${i}`).toBeNull();
        expect((await grant(g.refreshToken)).outcome, `round ${i}`).not.toBe("ok");
      }
    }
  });
});

describe("a code exchange that is already running when the person ends their connections (the real token route)", () => {
  async function exchange(code: string) {
    const { POST } = await import("@/app/api/mcp/oauth/token/route");
    const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: CLAUDE_REDIRECT, client_id: claudeId, code_verifier: VERIFIER });
    const res = await POST(new Request("https://ulm.example.com/api/mcp/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body }));
    return { status: res.status, body: (await res.json()) as Record<string, string> };
  }
  afterEach(() => {
    route.midway = null;
  });
  it("undisturbed, the exchange hands out a working pair (the control)", async () => {
    const r = await exchange(await mintCode(pA, A, claudeId, CLAUDE_REDIRECT));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await tokens.verifyAccessToken(service, r.body.access_token!)).not.toBeNull();
    expect(liveTokens(A)).toBe(1);
  });
  it.each(["all", "one"] as const)("ending (%s) after the code is marked used and before the token is minted: nothing is handed out, nothing is left", async (kind) => {
    const existing = await issuePair(A, claudeId);
    const code = await mintCode(pA, A, claudeId, CLAUDE_REDIRECT);
    let ended: Awaited<ReturnType<typeof conns.endAllConnections>> | null = null;
    route.midway = async () => {
      ended = kind === "all" ? await conns.endAllConnections(deps(pA, A)) : await conns.endConnection(deps(pA, A), existing.accessId);
    };
    const r = await exchange(code);
    expect(ended).toMatchObject({ ok: true });
    expect(r.status, JSON.stringify(r.body)).toBe(400);
    expect(r.body.error).toBe("invalid_grant");
    expect(r.body.access_token).toBeUndefined();
    expect(r.body.refresh_token).toBeUndefined();
    expect(liveTokens(A)).toBe(0);
    expect(renewalKeys(A)).toBe(0);
  });
});
