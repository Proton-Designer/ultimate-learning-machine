import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { endAllConnections, endAllConnectionsSafely, endConnection, hostsFromRedirectUris, listConnections, permissionWords, type ConnectionDeps } from "../connections";

const ME = "11111111-1111-4111-8111-111111111111";
const T1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const T2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const NOW = new Date("2026-12-03T12:00:00Z");

type Call = { table: string; op: string; args: unknown[]; filters: [string, ...unknown[]][] };

/** A fake database client: records every call (table, command, filters) and answers from a script keyed by "table.op". */
function fake(script: Record<string, { data?: unknown; error?: unknown; count?: number } | ((c: Call) => { data?: unknown; error?: unknown; count?: number })>) {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const call: Call = { table, op: "select", args: [], filters: [] };
      const reply = () => {
        calls.push(call);
        const s = script[`${table}.${call.op}`];
        const r = typeof s === "function" ? s(call) : (s ?? { data: [] });
        return { data: r.data ?? null, error: r.error ?? null, count: r.count ?? null };
      };
      const b: Record<string, unknown> = {};
      const chain = (name: string) => (...a: unknown[]) => {
        if (["select", "update", "delete", "insert"].includes(name)) {
          if (!(name === "select" && call.op !== "select")) call.op = call.op === "select" ? name : call.op;
          call.args.push(a);
        } else call.filters.push([name, ...a]);
        return b;
      };
      for (const n of ["select", "update", "delete", "insert", "eq", "in", "is", "order", "limit"]) b[n] = chain(n);
      b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(reply()).then(res, rej);
      return b;
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

const deps = (person: SupabaseClient, service: SupabaseClient | null): ConnectionDeps => ({ person, service, userId: ME, now: NOW });
const tokenRow = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: "OAuth: Claude", scopes: ["read"], created_at: "2026-12-01T10:00:00Z", last_used_at: null, expires_at: null, client_kind: "mcp_oauth", ...extra });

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
  it("reads only the person's own live tokens (id filter, not revoked) and joins the app's name and website through the renewal keys", async () => {
    const person = fake({
      "mcp_access_tokens.select": { data: [tokenRow(T1, { scopes: ["read", "jobs"], last_used_at: "2026-12-02T09:00:00Z" }), tokenRow(T2, { label: "OAuth: unnamed connector" })] },
      "mcp_oauth_refresh_tokens.select": { data: [{ access_token_id: T1, client_id: "cid-1" }] },
    });
    const service = fake({ "mcp_oauth_clients.select": { data: [{ client_id: "cid-1", client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] }] } });
    const r = await listConnections(deps(person.client, service.client));
    expect(r).toEqual({
      ok: true,
      connections: [
        { id: T1, appName: "Claude", host: "claude.ai", permissions: [expect.stringMatching(/^Read/), expect.stringMatching(/^Do AI work/)], createdAt: "2026-12-01T10:00:00Z", lastUsedAt: "2026-12-02T09:00:00Z" },
        { id: T2, appName: "An app that did not give a name", host: null, permissions: [expect.stringMatching(/^Read/)], createdAt: "2026-12-01T10:00:00Z", lastUsedAt: null },
      ],
    });
    const tokensCall = person.calls.find((c) => c.table === "mcp_access_tokens")!;
    expect(tokensCall.filters).toContainEqual(["eq", "user_id", ME]);
    expect(tokensCall.filters).toContainEqual(["is", "revoked_at", null]);
    const links = person.calls.find((c) => c.table === "mcp_oauth_refresh_tokens")!;
    expect(links.filters).toContainEqual(["eq", "user_id", ME]);
    expect(service.calls).toHaveLength(1);
    expect(service.calls[0]!.filters).toEqual([["in", "client_id", ["cid-1"]]]); // only registrations that belong to this person's own tokens
  });
  it("leaves out an expired token, keeps one that never expires or expires later", async () => {
    const person = fake({
      "mcp_access_tokens.select": { data: [tokenRow(T1, { expires_at: "2026-12-03T11:59:59Z" }), tokenRow(T2, { expires_at: "2026-12-03T12:00:01Z" })] },
    });
    const r = await listConnections(deps(person.client, null));
    expect(r.ok && r.connections.map((c) => c.id)).toEqual([T2]);
  });
  it("says none as an empty list and asks nothing more", async () => {
    const person = fake({ "mcp_access_tokens.select": { data: [] } });
    const service = fake({});
    expect(await listConnections(deps(person.client, service.client))).toEqual({ ok: true, connections: [] });
    expect(person.calls).toHaveLength(1);
    expect(service.calls).toHaveLength(0);
  });
  it("a database error is 'could not load', not an empty list (an empty list would say 'no connections' wrongly)", async () => {
    const person = fake({ "mcp_access_tokens.select": { error: { message: "boom" } } });
    expect(await listConnections(deps(person.client, null))).toEqual({ ok: false });
  });
  it("the server key missing or failing only costs the app's name and website; the connection is still listed", async () => {
    const mk = () => fake({ "mcp_access_tokens.select": { data: [tokenRow(T1)] }, "mcp_oauth_refresh_tokens.select": { data: [{ access_token_id: T1, client_id: "cid-1" }] } });
    const none = await listConnections(deps(mk().client, null));
    expect(none.ok && none.connections[0]).toMatchObject({ id: T1, appName: "Claude", host: null });
    const failing = { from: () => { throw new Error("no key"); } } as unknown as SupabaseClient;
    const thrown = await listConnections(deps(mk().client, failing));
    expect(thrown.ok && thrown.connections[0]).toMatchObject({ id: T1, host: null });
    const errored = fake({ "mcp_oauth_clients.select": { error: { message: "nope" } } });
    const e = await listConnections(deps(mk().client, errored.client));
    expect(e.ok && e.connections).toHaveLength(1);
  });
  it("a personal token (not from an app) is named plainly", async () => {
    const person = fake({ "mcp_access_tokens.select": { data: [tokenRow(T1, { label: null, client_kind: "pat" })] } });
    const r = await listConnections(deps(person.client, null));
    expect(r.ok && r.connections[0]!.appName).toBe("A personal token");
  });
});

describe("endConnection", () => {
  it("revokes ONE token of this person, then deletes only that token's renewal keys of this person (the server key, id and person filtered)", async () => {
    const person = fake({ "mcp_access_tokens.update": { data: [{ id: T1 }] }, "mcp_oauth_refresh_tokens.select": { count: 1 } });
    const service = fake({ "mcp_oauth_refresh_tokens.delete": {} });
    const r = await endConnection(deps(person.client, service.client), T1);
    expect(r).toMatchObject({ ok: true, ended: 1 });
    expect(r.message).toBe("Ended. That app can no longer use your ULM account, and it cannot sign in again unless you connect it again.");
    const upd = person.calls.find((c) => c.op === "update")!;
    expect(upd.args[0]).toEqual([{ revoked_at: NOW.toISOString() }]);
    expect(upd.filters).toEqual(expect.arrayContaining([["eq", "id", T1], ["eq", "user_id", ME], ["is", "revoked_at", null]]));
    const del = service.calls.find((c) => c.op === "delete")!;
    expect(del.table).toBe("mcp_oauth_refresh_tokens");
    expect(del.filters).toEqual(expect.arrayContaining([["eq", "user_id", ME], ["eq", "access_token_id", T1]]));
    expect(del.filters).toHaveLength(2);
  });
  it("a token that is not the person's (or already ended) ends nothing and says so; no server key needed", async () => {
    const person = fake({ "mcp_access_tokens.update": { data: [] }, "mcp_oauth_refresh_tokens.select": { count: 0 } });
    const service = fake({});
    const r = await endConnection(deps(person.client, service.client), T2);
    expect(r).toEqual({ ok: true, ended: 0, message: "That connection was already ended." });
    expect(service.calls).toHaveLength(0);
  });
  it("a revoke that changed nothing while the token is STILL live (refused by the row rules) is a failure and takes no renewal key away", async () => {
    const person = fake({ "mcp_access_tokens.update": { data: [] }, "mcp_access_tokens.select": { data: [{ id: T1 }] }, "mcp_oauth_refresh_tokens.select": { count: 1 } });
    const service = fake({});
    const r = await endConnection(deps(person.client, service.client), T1);
    expect(r).toMatchObject({ ok: false, ended: 0 });
    expect(r.message).toMatch(/may still be connected/);
    expect(service.calls).toHaveLength(0);
    expect(person.calls.some((c) => c.table === "mcp_oauth_refresh_tokens")).toBe(false);
  });
  it("not being able to tell whether the token is still live (nothing changed) is a failure too", async () => {
    const person = fake({ "mcp_access_tokens.update": { data: [] }, "mcp_access_tokens.select": { error: { message: "x" } } });
    const service = fake({});
    expect((await endConnection(deps(person.client, service.client), T1)).ok).toBe(false);
    expect(service.calls).toHaveLength(0);
  });
  it("an id that is not an id is refused before any database call", async () => {
    const person = fake({});
    for (const bad of ["", "abc", "1; drop table x", `${T1}%`, null as unknown as string, 5 as unknown as string]) {
      expect((await endConnection(deps(person.client, null), bad)).ok).toBe(false);
    }
    expect(person.calls).toHaveLength(0);
  });
  it("the revoke failing is a failure; the renewal keys are not touched, and the answer does not say 'Ended'", async () => {
    const person = fake({ "mcp_access_tokens.update": { error: { message: "down" } } });
    const service = fake({});
    const r = await endConnection(deps(person.client, service.client), T1);
    expect(r.ok).toBe(false);
    expect(r.message).not.toMatch(/^Ended/);
    expect(r.message).toMatch(/may still be connected/);
    expect(service.calls).toHaveLength(0);
  });
  it("the renewal-key cleanup failing (error, throw, or no server key) is a failure that says what is done and what is not", async () => {
    const mk = () => fake({ "mcp_access_tokens.update": { data: [{ id: T1 }] }, "mcp_oauth_refresh_tokens.select": { count: 2 } });
    const errored = await endConnection(deps(mk().client, fake({ "mcp_oauth_refresh_tokens.delete": { error: { message: "x" } } }).client), T1);
    const thrown = await endConnection(deps(mk().client, { from: () => { throw new Error("x"); } } as unknown as SupabaseClient), T1);
    const nokey = await endConnection(deps(mk().client, null), T1);
    for (const r of [errored, thrown, nokey]) {
      expect(r.ok).toBe(false);
      expect(r.ended).toBe(1);
      expect(r.message).toMatch(/cut off, but we could not finish/);
      expect(r.message).not.toMatch(/^Ended/);
    }
  });
  it("not being able to tell whether renewal keys exist is a failure, not a success", async () => {
    const person = fake({ "mcp_access_tokens.update": { data: [{ id: T1 }] }, "mcp_oauth_refresh_tokens.select": { error: { message: "x" } } });
    expect((await endConnection(deps(person.client, fake({}).client), T1)).ok).toBe(false);
  });
});

describe("endAllConnections", () => {
  it("revokes every live token of this person and deletes every renewal key of this person, nothing else", async () => {
    const person = fake({ "mcp_access_tokens.update": { data: [{ id: T1 }, { id: T2 }] }, "mcp_oauth_refresh_tokens.select": { count: 3 } });
    const service = fake({});
    const r = await endAllConnections(deps(person.client, service.client));
    expect(r).toMatchObject({ ok: true, ended: 2 });
    expect(r.message).toBe("Ended all 2 connections. Those apps can no longer use your ULM account.");
    const upd = person.calls.find((c) => c.op === "update")!;
    expect(upd.filters).toEqual([["eq", "user_id", ME], ["is", "revoked_at", null]]);
    const del = service.calls.find((c) => c.op === "delete")!;
    expect(del.filters).toEqual([["eq", "user_id", ME]]);
  });
  it("a revoke that changed nothing while live tokens remain is a failure and removes no renewal key", async () => {
    const person = fake({ "mcp_access_tokens.update": { data: [] }, "mcp_access_tokens.select": { data: [{ id: T1 }] }, "mcp_oauth_refresh_tokens.select": { count: 2 } });
    const service = fake({});
    expect(await endAllConnections(deps(person.client, service.client))).toMatchObject({ ok: false, ended: 0 });
    expect(service.calls).toHaveLength(0);
  });
  it("nothing to end: success, and the server key is never used (so a setup without the key is not a false alarm)", async () => {
    const person = fake({ "mcp_access_tokens.update": { data: [] }, "mcp_oauth_refresh_tokens.select": { count: 0 } });
    const r = await endAllConnections(deps(person.client, null));
    expect(r).toEqual({ ok: true, ended: 0, message: "There was nothing to end." });
  });
  it("keys left behind and no server key: failure, honestly worded", async () => {
    const person = fake({ "mcp_access_tokens.update": { data: [] }, "mcp_oauth_refresh_tokens.select": { count: 1 } });
    const r = await endAllConnections(deps(person.client, null));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/could not finish clearing/);
  });
  it("revoke error: failure with nothing claimed; cleanup error: failure that says the apps were cut off", async () => {
    const a = await endAllConnections(deps(fake({ "mcp_access_tokens.update": { error: { message: "x" } } }).client, null));
    expect(a).toMatchObject({ ok: false, ended: 0 });
    const b = await endAllConnections(deps(fake({ "mcp_access_tokens.update": { data: [{ id: T1 }] }, "mcp_oauth_refresh_tokens.select": { count: 1 } }).client, fake({ "mcp_oauth_refresh_tokens.delete": { error: { message: "x" } } }).client));
    expect(b).toMatchObject({ ok: false, ended: 1 });
    expect(b.message).toMatch(/cut off/);
  });
  it("one connection is said in the singular", async () => {
    const person = fake({ "mcp_access_tokens.update": { data: [{ id: T1 }] }, "mcp_oauth_refresh_tokens.select": { count: 0 } });
    expect((await endAllConnections(deps(person.client, null))).message).toBe("Ended the one connection. That app can no longer use your ULM account.");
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
    const person = fake({ "mcp_access_tokens.update": { data: [] }, "mcp_access_tokens.select": { data: [] }, "mcp_oauth_refresh_tokens.select": { count: 0 } });
    expect(await endAllConnectionsSafely(person.client, ME)).toEqual({ ok: true, ended: 0, message: "There was nothing to end." });
  });
});
