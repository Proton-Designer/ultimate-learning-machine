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
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { signJwt } from "../integration/fake-services";

const CONTAINER = process.env.ULM_CN_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_CN_REST_PORT ?? 0);
const SECRET = process.env.ULM_CN_JWT_SECRET ?? "";
const A = "aaaaaaaa-9999-0000-0000-00000000000a";
const B = "bbbbbbbb-9999-0000-0000-00000000000b";
const CLAUDE_REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const GPT_REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";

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
  pA = rest(signJwt(SECRET, { sub: A, role: "authenticated" }));
  pB = rest(signJwt(SECRET, { sub: B, role: "authenticated" }));
  cA = rest(await mintSessionJwt(A));
  claudeId = await newClient("Claude", CLAUDE_REDIRECT);
  gptId = await newClient("ChatGPT", GPT_REDIRECT);
});
beforeEach(() => {
  if (CONTAINER) psql(`delete from public.mcp_access_tokens where user_id in ('${A}', '${B}')`); // renewal keys go with them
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
  it("leaves out an ended connection and an expired one", async () => {
    const live = await issuePair(A, claudeId);
    const ended = await issuePair(A, claudeId);
    const old = await issuePair(A, gptId, ["read"], new Date(Date.now() + 1_000).toISOString());
    psql(`update public.mcp_access_tokens set revoked_at = now() where id = '${ended.accessId}'`);
    psql(`update public.mcp_access_tokens set expires_at = now() - interval '1 minute', created_at = now() - interval '2 minutes' where id = '${old.accessId}'`);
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
