import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { endAllConnections, endAllConnectionsSafely, endConnection, hostsFromRedirectUris, listConnections, permissionWords, type ConnectionDeps } from "../connections";
import { fakeDb, type Call, type Tables } from "./fake-db";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const T = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${n}`;
const NOW = new Date("2026-12-03T12:00:00Z");
const RENEWED = "2026-12-03T11:59:00.123456+00:00";

const token = (id: string, user = ME, extra: Record<string, unknown> = {}) => ({ id, user_id: user, label: "OAuth: Claude", scopes: ["read"], created_at: "2026-12-01T10:00:00Z", last_used_at: null, expires_at: null, revoked_at: null, client_kind: "mcp_oauth", ...extra });
const key = (id: string, accessId: string, user = ME, extra: Record<string, unknown> = {}) => ({ id, user_id: user, access_token_id: accessId, client_id: "cid-claude", created_at: "2026-12-01T10:00:00Z", rotated_at: null, ...extra });
const code = (id: string, user = ME, client = "cid-claude", extra: Record<string, unknown> = {}) => ({ id, user_id: user, client_id: client, used_at: null, ...extra });
const clients = [
  { client_id: "cid-claude", client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] },
  { client_id: "cid-gpt", client_name: "ChatGPT", redirect_uris: ["https://chatgpt.com/cb"] },
];
const world = (t: Partial<Tables> = {}): Tables => ({ mcp_access_tokens: [], mcp_oauth_refresh_tokens: [], mcp_oauth_codes: [], mcp_oauth_clients: structuredClone(clients), ...(t as Tables) });

type Hooks = Parameters<typeof fakeDb>[2];
function setup(tables: Tables, opts: { person?: Hooks; service?: Hooks; noKey?: boolean; userId?: string; sessionOf?: string } = {}) {
  const calls: Call[] = [];
  const person = fakeDb(tables, { userId: opts.sessionOf ?? ME, label: "person" }, { ...opts.person, calls });
  const service = fakeDb(tables, { userId: null, label: "service" }, { ...opts.service, calls });
  const deps: ConnectionDeps = { person: person.client, service: opts.noKey ? null : service.client, userId: opts.userId ?? ME, now: NOW };
  return { deps, calls, tables };
}
const liveIds = (t: Tables, user = ME) => t.mcp_access_tokens!.filter((r) => r.user_id === user && r.revoked_at === null).map((r) => r.id);
const keyIds = (t: Tables) => t.mcp_oauth_refresh_tokens!.map((r) => r.id).sort();
const codeIds = (t: Tables) => t.mcp_oauth_codes!.map((r) => r.id).sort();
/** The renewal step as the database does it: the used key is marked, the old token revoked, a new token and key made, all at one instant. */
function renew(t: Tables, oldToken: string, newToken: string, at = RENEWED) {
  const k = t.mcp_oauth_refresh_tokens!.find((r) => r.access_token_id === oldToken && r.rotated_at === null)!;
  k.rotated_at = at;
  t.mcp_access_tokens!.find((r) => r.id === oldToken)!.revoked_at ??= at;
  t.mcp_access_tokens!.push(token(newToken, k.user_id as string, { created_at: at }));
  t.mcp_oauth_refresh_tokens!.push(key(`k-${newToken}`, newToken, k.user_id as string, { client_id: k.client_id, created_at: at }));
}

describe("permissionWords / hostsFromRedirectUris", () => {
  it("says each scope in plain words, in a fixed order, and never hides one it does not know", () => {
    expect(permissionWords(["jobs", "read"])).toEqual([expect.stringMatching(/^Read your books/), expect.stringMatching(/^Do AI work/)]);
    expect(permissionWords(["write"])).toEqual([expect.stringMatching(/^Make changes/)]);
    expect(permissionWords(["read", "admin"]).at(-1)).toMatch(/does not recognise/);
    expect(permissionWords([])).toEqual([]);
  });
  it("names the website host only: no path, no query; an app on this computer is said as such; duplicates once", () => {
    expect(hostsFromRedirectUris(["https://claude.ai/api/mcp/auth_callback?x=1", "https://claude.ai/other"])).toEqual(["claude.ai"]);
    expect(hostsFromRedirectUris(["https://chatgpt.com/cb", "https://claude.ai/cb"])).toEqual(["chatgpt.com", "claude.ai"]);
    expect(hostsFromRedirectUris(["http://127.0.0.1:5555/callback", "http://localhost:9/cb"])).toEqual(["an app on this computer"]);
    expect(hostsFromRedirectUris(["cursor://auth/cb"])).toEqual(["an app on your device"]);
    expect(hostsFromRedirectUris(["not a url", undefined as unknown as string])).toEqual([]);
    expect(hostsFromRedirectUris(null)).toEqual([]);
  });
});

describe("listConnections", () => {
  it("lists the person's own live connections with the app's name and website, newest data only, never another person's", async () => {
    const t = world({
      mcp_access_tokens: [token(T(1), ME, { scopes: ["read", "jobs"], last_used_at: "2026-12-02T09:00:00Z" }), token(T(2), ME, { label: "OAuth: unnamed connector" }), token(T(3), OTHER), token(T(4), ME, { revoked_at: "2026-12-02T00:00:00Z" })],
      mcp_oauth_refresh_tokens: [key("k1", T(1)), key("k3", T(3), OTHER)],
    });
    const s = setup(t);
    const r = await listConnections(s.deps);
    expect(r).toEqual({
      ok: true,
      connections: [
        { id: T(1), appName: "Claude", host: "claude.ai", permissions: [expect.stringMatching(/^Read/), expect.stringMatching(/^Do AI work/)], createdAt: "2026-12-01T10:00:00Z", lastUsedAt: "2026-12-02T09:00:00Z", dormant: false },
        { id: T(2), appName: "An app that did not give a name", host: null, permissions: [expect.stringMatching(/^Read/)], createdAt: "2026-12-01T10:00:00Z", lastUsedAt: null, dormant: false },
      ],
    });
    for (const c of s.calls.filter((c) => c.who === "person")) expect(c.filters, `${c.table}`).toContainEqual(["eq", "user_id", ME]);
    expect(s.calls.filter((c) => c.who === "service")).toEqual([expect.objectContaining({ table: "mcp_oauth_clients", filters: [["in", "client_id", ["cid-claude"]]] })]);
  });
  it("an access token that has RUN OUT but still has an unused renewal key is listed (the app can come back), marked dormant", async () => {
    const past = "2026-11-01T00:00:00Z";
    const t = world({
      mcp_access_tokens: [token(T(1), ME, { expires_at: past }), token(T(2), ME, { expires_at: past }), token(T(3), ME, { expires_at: past }), token(T(4), ME, { expires_at: "2026-12-03T12:00:01Z" }), token(T(5), ME, { expires_at: "2026-12-03T11:59:59Z" })],
      mcp_oauth_refresh_tokens: [key("k1", T(1)), key("k2", T(2), ME, { rotated_at: past }), key("k5", T(5))],
    });
    const r = await listConnections(setup(t).deps);
    expect(r.ok && r.connections.map((c) => [c.id, c.dormant])).toEqual([
      [T(1), true], // run out, unused key: still a way in
      [T(4), false], // not run out
      [T(5), true],
    ]);
  });
  it("another person's renewal key never makes my expired token look alive (or theirs visible)", async () => {
    const t = world({ mcp_access_tokens: [token(T(1), ME, { expires_at: "2026-11-01T00:00:00Z" })], mcp_oauth_refresh_tokens: [key("k9", T(1), OTHER)] });
    expect(await listConnections(setup(t).deps)).toEqual({ ok: true, connections: [] });
  });
  it("if the renewal keys cannot be read and a token has run out, say 'could not load' (never hide it as 'none'); with nothing run out the list still shows", async () => {
    const t = world({ mcp_access_tokens: [token(T(1), ME, { expires_at: "2026-11-01T00:00:00Z" })] });
    expect(await listConnections(setup(t, { person: { fail: ["mcp_oauth_refresh_tokens.select"] } }).deps)).toEqual({ ok: false });
    const fine = world({ mcp_access_tokens: [token(T(2))] });
    const r = await listConnections(setup(fine, { person: { fail: ["mcp_oauth_refresh_tokens.select"] } }).deps);
    expect(r.ok && r.connections).toHaveLength(1);
  });
  it("says none as an empty list and asks nothing more", async () => {
    const s = setup(world());
    expect(await listConnections(s.deps)).toEqual({ ok: true, connections: [] });
    expect(s.calls).toHaveLength(1);
  });
  it("a database error is 'could not load', not an empty list", async () => {
    expect(await listConnections(setup(world({ mcp_access_tokens: [token(T(1))] }), { person: { fail: ["mcp_access_tokens.select"] } }).deps)).toEqual({ ok: false });
  });
  it("the server key missing or failing only costs the app's name and website; the connection is still listed", async () => {
    const mk = () => world({ mcp_access_tokens: [token(T(1))], mcp_oauth_refresh_tokens: [key("k1", T(1))] });
    const none = await listConnections(setup(mk(), { noKey: true }).deps);
    expect(none.ok && none.connections[0]).toMatchObject({ id: T(1), appName: "Claude", host: null });
    const errored = await listConnections(setup(mk(), { service: { fail: ["mcp_oauth_clients.select"] } }).deps);
    expect(errored.ok && errored.connections).toHaveLength(1);
    const throwing = { ...setup(mk()).deps, service: { from: () => { throw new Error("no key"); } } as unknown as SupabaseClient };
    const thrown = await listConnections(throwing);
    expect(thrown.ok && thrown.connections[0]).toMatchObject({ id: T(1), host: null });
  });
  it("a personal token (not from an app) is named plainly", async () => {
    const r = await listConnections(setup(world({ mcp_access_tokens: [token(T(1), ME, { label: null, client_kind: "pat" })] })).deps);
    expect(r.ok && r.connections[0]!.appName).toBe("A personal token");
  });
});

describe("endConnection", () => {
  const two = () =>
    world({
      mcp_access_tokens: [token(T(1)), token(T(2)), token(T(3), OTHER)],
      mcp_oauth_refresh_tokens: [key("k1", T(1)), key("k2", T(2)), key("k3", T(3), OTHER)],
      mcp_oauth_codes: [code("c-claude"), code("c-gpt", ME, "cid-gpt"), code("c-used", ME, "cid-claude", { used_at: "2026-12-03T11:00:00Z" }), code("c-other", OTHER)],
    });
  it("revokes ONE connection of this person, removes only its renewal key and the sign-in codes of its app (used or not); everything else stays", async () => {
    const s = setup(two());
    const r = await endConnection(s.deps, T(1));
    expect(r).toEqual({ ok: true, ended: 1, message: "Ended. That app can no longer use your ULM account, and it cannot sign in again unless you connect it again." });
    expect(liveIds(s.tables)).toEqual([T(2)]); // the other connection of the same app is untouched
    expect(liveIds(s.tables, OTHER)).toEqual([T(3)]);
    expect(keyIds(s.tables)).toEqual(["k2", "k3"]);
    expect(codeIds(s.tables)).toEqual(["c-gpt", "c-other"]);
    for (const c of s.calls.filter((c) => c.who === "service" || c.op === "update")) expect(c.filters, `${c.table} ${c.op}`).toContainEqual(["eq", "user_id", ME]);
  });
  it("the unused codes are cleared BEFORE the token is revoked (so a code cannot be traded while we work)", async () => {
    const s = setup(two());
    await endConnection(s.deps, T(1));
    const first = s.calls.findIndex((c) => c.table === "mcp_oauth_codes" && c.op === "delete");
    const revoke = s.calls.findIndex((c) => c.table === "mcp_access_tokens" && c.op === "update");
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(revoke);
  });
  it("a renewal that happened since the screen was drawn is followed: the new token of that connection is ended too", async () => {
    const t = two();
    renew(t, T(1), T(5));
    renew(t, T(5), T(6), "2026-12-03T11:59:30.000001+00:00"); // and once more
    const s = setup(t);
    const r = await endConnection(s.deps, T(1));
    expect(r).toMatchObject({ ok: true, ended: 1 });
    expect(liveIds(s.tables)).toEqual([T(2)]);
    expect(keyIds(s.tables)).toEqual(["k2", "k3"]);
  });
  it("a renewal that commits while the revoke is waiting for it is followed too (the revoke then changes nothing)", async () => {
    let done = false;
    const s = setup(two(), { person: { before: (c, t) => { if (!done && c.table === "mcp_access_tokens" && c.op === "update") { done = true; renew(t, T(1), T(5)); } } } });
    const r = await endConnection(s.deps, T(1));
    expect(r).toMatchObject({ ok: true, ended: 1 });
    expect(liveIds(s.tables)).toEqual([T(2)]);
    expect(keyIds(s.tables)).toEqual(["k2", "k3"]);
  });
  it("a renewal that appears after the keys were removed is caught by the last look", async () => {
    let done = false;
    const s = setup(two(), { service: { after: (c, t) => { if (!done && c.table === "mcp_oauth_refresh_tokens" && c.op === "delete") { done = true; t.mcp_access_tokens!.find((r) => r.id === T(1))!.revoked_at = null; } } } });
    const r = await endConnection(s.deps, T(1));
    expect(r.ok).toBe(true);
    expect(liveIds(s.tables)).toEqual([T(2)]);
  });
  it("if the last look finds it live and cannot end it, the answer is NOT ok", async () => {
    let updates = 0;
    const s = setup(two(), {
      service: { after: (c, t) => { if (c.table === "mcp_oauth_refresh_tokens" && c.op === "delete") t.mcp_access_tokens!.find((r) => r.id === T(1))!.revoked_at = null; } },
      person: { before: (c) => { if (c.table === "mcp_access_tokens" && c.op === "update" && ++updates > 1) c.filters.push(["eq", "id", "nobody"]); } },
    });
    const r = await endConnection(s.deps, T(1));
    expect(r.ok).toBe(false);
    expect(r.message).not.toMatch(/^Ended/);
    expect(liveIds(s.tables)).toContain(T(1));
  });
  it("another person's connection cannot be ended (their id, or my id with their session): nothing changes and no key or code of theirs goes", async () => {
    const s = setup(two());
    expect(await endConnection(s.deps, T(3))).toEqual({ ok: true, ended: 0, message: "That connection was already ended." });
    expect(liveIds(s.tables, OTHER)).toEqual([T(3)]);
    expect(keyIds(s.tables)).toEqual(["k1", "k2", "k3"]);
    expect(codeIds(s.tables)).toEqual(["c-claude", "c-gpt", "c-other", "c-used"]);
    const wrong = setup(two(), { sessionOf: OTHER });
    const r = await endConnection(wrong.deps, T(1));
    expect(r.ended).toBe(0);
    expect(liveIds(wrong.tables)).toEqual([T(1), T(2)]);
    expect(keyIds(wrong.tables)).toEqual(["k1", "k2", "k3"]);
  });
  it("a revoke that changes nothing while the token is still live (no right to the row) is a failure and takes no renewal key away", async () => {
    const s = setup(two(), { person: { before: (c) => { if (c.op === "update") c.filters.push(["eq", "id", "nobody"]); } } });
    const r = await endConnection(s.deps, T(1));
    expect(r).toMatchObject({ ok: false, ended: 0 });
    expect(r.message).toMatch(/may still be connected/);
    expect(keyIds(s.tables)).toEqual(["k1", "k2", "k3"]);
  });
  it("an id that is not an id is refused before any database call", async () => {
    const s = setup(two());
    for (const bad of ["", "abc", "1; drop table x", `${T(1)}%`, null as unknown as string, 5 as unknown as string]) expect((await endConnection(s.deps, bad)).ok).toBe(false);
    expect(s.calls).toHaveLength(0);
  });
  it.each(["mcp_oauth_refresh_tokens.select", "mcp_access_tokens.update", "mcp_access_tokens.select"])("when %s fails the answer is not ok and never says Ended", async (f) => {
    const t = two();
    if (f === "mcp_access_tokens.select") t.mcp_access_tokens![0]!.revoked_at = "x"; // so the "still live?" look is needed
    const r = await endConnection(setup(t, { person: { fail: [f] } }).deps, T(1));
    expect(r.ok).toBe(false);
    expect(r.message).not.toMatch(/^Ended/);
  });
  it("a failure deleting the renewal keys (error, throw, no server key) is a failure that says the app was cut off", async () => {
    const noCodes = () => ({ ...two(), mcp_oauth_codes: [] }); // only the keys can fail here (codes have their own words, below)
    const errored = await endConnection(setup(two(), { service: { fail: ["mcp_oauth_refresh_tokens.delete"] } }).deps, T(1));
    const nokey = await endConnection(setup(noCodes(), { noKey: true }).deps, T(1));
    const base = setup(noCodes());
    const thrown = await endConnection({ ...base.deps, service: { from: () => { throw new Error("x"); } } as unknown as SupabaseClient }, T(1));
    for (const r of [errored, nokey, thrown]) {
      expect(r.ok).toBe(false);
      expect(r.ended).toBe(1);
      expect(r.message).toMatch(/cut off, but we could not finish/);
    }
  });
  it("a failure clearing the codes, or not being able to look for them, is not ok", async () => {
    const a = setup(two(), { service: { fail: ["mcp_oauth_codes.delete"] } });
    const r = await endConnection(a.deps, T(1));
    expect(r).toMatchObject({ ok: false, ended: 1 });
    expect(liveIds(a.tables)).toEqual([T(2)]);
    const b = setup(two(), { person: { fail: ["mcp_oauth_codes.select"] } });
    expect((await endConnection(b.deps, T(1))).ok).toBe(false);
  });
});

describe("endAllConnections", () => {
  const mine = () =>
    world({
      mcp_access_tokens: [token(T(1)), token(T(2), ME, { expires_at: "2026-11-01T00:00:00Z" }), token(T(3), OTHER)],
      mcp_oauth_refresh_tokens: [key("k1", T(1)), key("k2", T(2)), key("k3", T(3), OTHER)],
      mcp_oauth_codes: [code("c1"), code("c2", ME, "cid-gpt"), code("c-used", ME, "cid-claude", { used_at: "x" }), code("c-other", OTHER)],
    });
  it("revokes every token of the person (run out ones too), removes every renewal key and sign-in code of the person (used or not), nothing of anyone else", async () => {
    const s = setup(mine());
    const r = await endAllConnections(s.deps);
    expect(r).toEqual({ ok: true, ended: 2, message: "Ended all 2 connections. Those apps can no longer use your ULM account." });
    expect(liveIds(s.tables)).toEqual([]);
    expect(liveIds(s.tables, OTHER)).toEqual([T(3)]);
    expect(keyIds(s.tables)).toEqual(["k3"]);
    expect(codeIds(s.tables)).toEqual(["c-other"]);
    const first = s.calls.findIndex((c) => c.table === "mcp_oauth_codes" && c.op === "delete");
    expect(first).toBeLessThan(s.calls.findIndex((c) => c.table === "mcp_access_tokens" && c.op === "update"));
  });
  it("a renewal that commits between the revoke and the key delete leaves nothing live", async () => {
    let done = false;
    const s = setup(mine(), { person: { after: (c, t) => { if (!done && c.table === "mcp_access_tokens" && c.op === "update") { done = true; t.mcp_access_tokens!.push(token(T(7))); t.mcp_oauth_refresh_tokens!.push(key("k7", T(7))); } } } });
    const r = await endAllConnections(s.deps);
    expect(r.ok).toBe(true);
    expect(r.ended).toBe(3);
    expect(liveIds(s.tables)).toEqual([]);
    expect(keyIds(s.tables)).toEqual(["k3"]);
  });
  it("a renewal that commits while the revoke is waiting for it (the revoke changes nothing, yet the new token is live) is ended too, not reported as a failure", async () => {
    let done = false;
    let renewedNow: (() => void) | null = null;
    const one = world({ mcp_access_tokens: [token(T(1))], mcp_oauth_refresh_tokens: [key("k1", T(1))] });
    // as the database does it: the waiting statement finds the old row already revoked by the renewal, and cannot see the renewal's new row
    const s = setup(one, {
      person: {
        before: (c, t) => {
          if (!done && c.table === "mcp_access_tokens" && c.op === "update") {
            done = true;
            t.mcp_access_tokens![0]!.revoked_at = RENEWED;
            renewedNow = () => {
              t.mcp_oauth_refresh_tokens![0]!.rotated_at = RENEWED;
              t.mcp_access_tokens!.push(token(T(5), ME, { created_at: RENEWED }));
              t.mcp_oauth_refresh_tokens!.push(key("k5", T(5), ME, { created_at: RENEWED }));
            };
          }
        },
        after: () => {
          renewedNow?.();
          renewedNow = null;
        },
      },
    });
    const r = await endAllConnections(s.deps);
    expect(r).toMatchObject({ ok: true, ended: 1 });
    expect(liveIds(s.tables)).toEqual([]);
    expect(keyIds(s.tables)).toEqual([]);
  });
  it("a token that appears AFTER the keys were removed (a renewal committed in between) is revoked by the last pass", async () => {
    let done = false;
    const s = setup(mine(), { service: { after: (c, t) => { if (!done && c.table === "mcp_oauth_refresh_tokens" && c.op === "delete") { done = true; t.mcp_access_tokens!.push(token(T(8))); } } } });
    const r = await endAllConnections(s.deps);
    expect(r.ok).toBe(true);
    expect(liveIds(s.tables)).toEqual([]);
  });
  it("if the last look finds a token live that cannot be ended, the answer is NOT ok", async () => {
    let keysGone = false;
    const s = setup(mine(), {
      service: { after: (c, t) => { if (c.table === "mcp_oauth_refresh_tokens" && c.op === "delete") { keysGone = true; t.mcp_access_tokens!.find((r) => r.id === T(1))!.revoked_at = null; } } },
      person: { before: (c) => { if (keysGone && c.table === "mcp_access_tokens" && c.op === "update") c.filters.push(["eq", "id", "nobody"]); } },
    });
    const r = await endAllConnections(s.deps);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/may still be connected/);
    expect(liveIds(s.tables)).toEqual([T(1)]);
  });
  it("if live tokens keep appearing, it gives up and says it did not work", async () => {
    let n = 0;
    const s = setup(mine(), { person: { after: (c, t) => { if (c.table === "mcp_access_tokens" && c.op === "update") t.mcp_access_tokens!.push(token(`x-${n++}`)); } } });
    const r = await endAllConnections(s.deps);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/may still be connected/);
  });
  it("nothing to end: success, and the server key is never needed (a setup without it is not a false alarm)", async () => {
    expect(await endAllConnections(setup(world(), { noKey: true }).deps)).toEqual({ ok: true, ended: 0, message: "There was nothing to end." });
  });
  it("unused codes or keys left and no server key: failure, honestly worded", async () => {
    const keys = await endAllConnections(setup(world({ mcp_oauth_refresh_tokens: [key("k1", T(1))] }), { noKey: true }).deps);
    const codes = await endAllConnections(setup(world({ mcp_oauth_codes: [code("c1")] }), { noKey: true }).deps);
    expect(keys.ok || codes.ok).toBe(false);
    expect(keys.message).toMatch(/could not finish clearing/);
    expect(codes.message).toMatch(/could not remove sign-ins .*Press End all again/);
    expect(codes.message).not.toMatch(/cut off/);
  });
  it("a refused revoke (still live afterwards) is a failure and removes no key", async () => {
    const s = setup(mine(), { person: { before: (c) => { if (c.op === "update") c.filters.push(["eq", "id", "nobody"]); } } });
    expect(await endAllConnections(s.deps)).toMatchObject({ ok: false, ended: 0 });
    expect(keyIds(s.tables)).toEqual(["k1", "k2", "k3"]);
  });
  it("when the tokens cannot be looked at after the revoke, the answer is not ok and no renewal key is removed", async () => {
    const s = setup(mine(), { person: { fail: ["mcp_access_tokens.select"] } });
    expect((await endAllConnections(s.deps)).ok).toBe(false);
    expect(keyIds(s.tables)).toEqual(["k1", "k2", "k3"]);
  });
  it.each(["mcp_access_tokens.update", "mcp_oauth_refresh_tokens.select"])("when %s fails the answer is not ok", async (f) => {
    expect((await endAllConnections(setup(mine(), { person: { fail: [f] } }).deps)).ok).toBe(false);
  });
  it("a failure deleting keys or codes: not ok, apps said cut off", async () => {
    const k = await endAllConnections(setup(mine(), { service: { fail: ["mcp_oauth_refresh_tokens.delete"] } }).deps);
    const c = await endAllConnections(setup(mine(), { service: { fail: ["mcp_oauth_codes.delete"] } }).deps);
    const look = await endAllConnections(setup(mine(), { person: { fail: ["mcp_oauth_codes.select"] } }).deps);
    expect(k.ok || c.ok || look.ok).toBe(false);
    expect(k.message).toMatch(/cut off, but we could not finish/);
    for (const r of [c, look]) {
      expect(r.message).toMatch(/could not remove sign-ins/);
      expect(r.message).not.toMatch(/cut off/);
    }
  });
  it("a USED sign-in code on its own is deleted too (it may belong to an exchange that is still running)", async () => {
    const s = setup(world({ mcp_oauth_codes: [code("c-used", ME, "cid-claude", { used_at: "2026-12-03T11:59:59Z" })] }));
    expect(await endAllConnections(s.deps)).toMatchObject({ ok: true });
    expect(codeIds(s.tables)).toEqual([]);
  });
  /** the code delete fails the first time only */
  const failsOnce = () => {
    let n = 0;
    const fail: string[] = []; // the same list the fake database reads, changed around each command
    const hooks: Hooks = { fail, before: (c) => void fail.splice(0, fail.length, ...(c.table === "mcp_oauth_codes" && c.op === "delete" && ++n === 1 ? ["mcp_oauth_codes.delete"] : [])) };
    return hooks;
  };
  it("end all: codes that could not be removed at the start are tried once more, before the last revoke, and then it is a success", async () => {
    const s = setup(mine(), { service: failsOnce() });
    expect(await endAllConnections(s.deps)).toMatchObject({ ok: true, ended: 2 });
    expect(codeIds(s.tables)).toEqual(["c-other"]);
    const deletes = s.calls.map((c, i) => (c.table === "mcp_oauth_codes" && c.op === "delete" ? i : -1)).filter((i) => i >= 0);
    expect(deletes).toHaveLength(2);
    expect(s.calls.map((c) => `${c.table}.${c.op}`).lastIndexOf("mcp_access_tokens.update")).toBeGreaterThan(deletes[1]!);
  });
  it("end one: the same second try; a success then says to look for a new connection", async () => {
    const s = setup(mine(), { service: failsOnce() });
    const r = await endConnection(s.deps, T(1));
    expect(r).toEqual({ ok: true, ended: 1, message: "Ended. If a new connection from this app shows in the list, end it too." });
    expect(codeIds(s.tables)).toEqual(["c-other", "c2"]);
  });
  it("end one with codes that cannot be removed: not ok, never 'cut off', and pressing AGAIN still removes them (the keys are kept to find the app)", async () => {
    const tables = mine();
    const broken = setup(tables, { service: { fail: ["mcp_oauth_codes.delete"] } });
    for (let press = 0; press < 2; press++) {
      const r = await endConnection(broken.deps, T(1));
      expect(r.ok, `press ${press}`).toBe(false);
      expect(r.message).toMatch(/could not remove a sign-in .*Press End again/);
      expect(r.message).not.toMatch(/cut off/);
    }
    expect(liveIds(tables)).not.toContain(T(1));
    expect(keyIds(tables)).toContain("k1");
    const working = setup(tables);
    expect((await endConnection(working.deps, T(1))).ok).toBe(true);
    expect(codeIds(tables)).toEqual(["c-other", "c2"]);
    expect(keyIds(tables)).not.toContain("k1");
  });
  it("one connection is said in the singular", async () => {
    expect((await endAllConnections(setup(world({ mcp_access_tokens: [token(T(1))] })).deps)).message).toBe("Ended the one connection. That app can no longer use your ULM account.");
  });
});

describe("endAllConnectionsSafely (the password change's call)", () => {
  it("never throws: a database client that throws is a failure that says it did not work, not 'nothing to end'", async () => {
    const throwing = { from: () => { throw new Error("down"); } } as unknown as SupabaseClient;
    const r = await endAllConnectionsSafely(throwing, ME);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/may still be connected/);
  });
  it("without the server key set up it still works for a person with nothing connected (no false alarm)", async () => {
    const person = fakeDb(world(), { userId: ME, label: "person" });
    expect(await endAllConnectionsSafely(person.client, ME)).toEqual({ ok: true, ended: 0, message: "There was nothing to end." });
  });
});
