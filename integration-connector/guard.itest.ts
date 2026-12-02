/**
 * Connector sessions cannot make, change or delete access tokens or authorization codes (card 14c0), on a LOCAL throwaway database
 * (scripts/test-connector-login.sh), as two different people.
 *
 * REAL: the database with the first files and `20261202000300_connector_session_guard.sql`, PostgREST, and the app's own
 * `mintSessionJwt` (which adds the claim the policies read). A person's OWN browser session is signed here without the claim (it is what the
 * sign-in page and the settings screen use); the server's service key is signed as role service_role.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signJwt } from "../integration/fake-services";

const CONTAINER = process.env.ULM_CN_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_CN_REST_PORT ?? 0);
const SECRET = process.env.ULM_CN_JWT_SECRET ?? "";
const A = "aaaaaaaa-6666-0000-0000-00000000000a";
const B = "bbbbbbbb-6666-0000-0000-00000000000b";
const CLIENT = "ulm_client_guard_test";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
}
const count = (sql: string) => Number(psql(sql));
const rest = (jwt: string) => new PostgrestClient(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${jwt}` } }) as unknown as SupabaseClient;

let cA: SupabaseClient; // the connector's session for A (minted by the app, carries the claim)
let cB: SupabaseClient;
let pA: SupabaseClient; // A's own browser session (no claim)
let pB: SupabaseClient;
let service: SupabaseClient;

const tokenRow = (user: string, hash: string) => ({ user_id: user, token_hash: hash, token_last4: "abcd", scopes: ["read"] });
const codeRow = (user: string, hash: string) => ({ code_hash: hash, client_id: CLIENT, user_id: user, redirect_uri: "https://a.example.com/cb", code_challenge: "c", code_challenge_method: "S256", scopes: ["read"], expires_at: new Date(Date.now() + 600_000).toISOString() });
const tokenCount = (user: string) => count(`select count(*) from public.mcp_access_tokens where user_id = '${user}'`);
const codeCount = (user: string) => count(`select count(*) from public.mcp_oauth_codes where user_id = '${user}'`);

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-connector-login.sh").not.toBe("");
  Object.assign(process.env, { SUPABASE_LEGACY_JWT_SECRET: SECRET, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${PORT}`, NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-only-public-key" });
  const { mintSessionJwt } = await import("@/lib/mcp/session");
  psql(`insert into auth.users (id, aud, role, email) values ('${A}', 'authenticated', 'authenticated', 'ga@test.invalid'), ('${B}', 'authenticated', 'authenticated', 'gb@test.invalid')`);
  psql(`insert into public.mcp_oauth_clients (client_id, client_name, redirect_uris) values ('${CLIENT}', 'Guard test', array['https://a.example.com/cb'])`);
  cA = rest(await mintSessionJwt(A));
  cB = rest(await mintSessionJwt(B));
  pA = rest(signJwt(SECRET, { sub: A, role: "authenticated" }));
  pB = rest(signJwt(SECRET, { sub: B, role: "authenticated" }));
  service = rest(signJwt(SECRET, { role: "service_role" }));
});
afterAll(() => {
  if (CONTAINER) psql(`delete from auth.users where id in ('${A}', '${B}'); delete from public.mcp_oauth_clients where client_id = '${CLIENT}'`);
});

describe("the database file: one restrictive policy for each of insert, update and delete on each of the two tables", () => {
  it.each(["mcp_access_tokens", "mcp_oauth_codes"])("%s", (table) => {
    for (const cmd of ["INSERT", "UPDATE", "DELETE"]) {
      const n = count(`select count(*) from pg_policies where schemaname = 'public' and tablename = '${table}' and permissive = 'RESTRICTIVE' and cmd = '${cmd}' and roles = '{authenticated}'`);
      expect(n, `${table} ${cmd}`).toBe(1);
    }
    // reading is not touched: no restrictive policy for select
    expect(count(`select count(*) from pg_policies where schemaname = 'public' and tablename = '${table}' and permissive = 'RESTRICTIVE' and cmd in ('SELECT', 'ALL')`)).toBe(0);
  });
});

describe("a connector session (the app's own minted one) cannot make, change or delete tokens", () => {
  it("cannot insert a token for its own person (a read-only connector cannot make itself a stronger token)", async () => {
    const before = tokenCount(A);
    const r = await cA.from("mcp_access_tokens").insert({ ...tokenRow(A, "guard-new-1"), scopes: ["read", "write", "jobs"] });
    expect(r.error, "the insert is refused").not.toBeNull();
    expect(tokenCount(A)).toBe(before);
  });
  it("cannot change a token (scopes, revoked_at, expiry) and cannot delete one: the rows are untouched", async () => {
    psql(`insert into public.mcp_access_tokens (user_id, token_hash, token_last4, scopes) values ('${A}', 'guard-a-1', 'abcd', array['read'])`);
    const up = await cA.from("mcp_access_tokens").update({ scopes: ["read", "write", "jobs"] }).eq("token_hash", "guard-a-1").select("id");
    expect((up.data ?? []).length, "the update reaches no row").toBe(0);
    const up2 = await cA.from("mcp_access_tokens").update({ revoked_at: null, expires_at: null }).eq("token_hash", "guard-a-1").select("id");
    expect((up2.data ?? []).length).toBe(0);
    const del = await cA.from("mcp_access_tokens").delete().eq("token_hash", "guard-a-1").select("id");
    expect((del.data ?? []).length, "the delete reaches no row").toBe(0);
    expect(psql(`select scopes from public.mcp_access_tokens where token_hash = 'guard-a-1'`)).toBe("{read}");
    expect(count(`select count(*) from public.mcp_access_tokens where token_hash = 'guard-a-1'`)).toBe(1);
  });
  it("can still read its own person's token rows, and still none of another person's", async () => {
    psql(`insert into public.mcp_access_tokens (user_id, token_hash, token_last4, scopes) values ('${B}', 'guard-b-1', 'abcd', array['read'])`);
    const mine = (await cA.from("mcp_access_tokens").select("token_hash")).data as { token_hash: string }[];
    expect(mine.map((r) => r.token_hash)).toContain("guard-a-1");
    expect(mine.map((r) => r.token_hash)).not.toContain("guard-b-1");
  });
});

describe("a connector session cannot make, change or delete authorization codes", () => {
  it("cannot insert a code (it could trade it for a token with chosen permissions)", async () => {
    const before = codeCount(A);
    const r = await cA.from("mcp_oauth_codes").insert(codeRow(A, "guard-code-new"));
    expect(r.error).not.toBeNull();
    expect(codeCount(A)).toBe(before);
  });
  it("cannot change or delete an existing code", async () => {
    psql(`insert into public.mcp_oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, code_challenge_method, scopes, expires_at) values ('guard-code-a', '${CLIENT}', '${A}', 'https://a.example.com/cb', 'c', 'S256', array['read'], now() + interval '10 minutes')`);
    const up = await cA.from("mcp_oauth_codes").update({ scopes: ["read", "write", "jobs"] }).eq("code_hash", "guard-code-a").select("id");
    expect((up.data ?? []).length).toBe(0);
    const del = await cA.from("mcp_oauth_codes").delete().eq("code_hash", "guard-code-a").select("id");
    expect((del.data ?? []).length).toBe(0);
    expect(psql(`select scopes from public.mcp_oauth_codes where code_hash = 'guard-code-a'`)).toBe("{read}");
  });
});

describe("normal people and the server work as before", () => {
  it("a person's own browser session (no claim) can still make, change and delete their own tokens and make their own codes", async () => {
    const ins = await pA.from("mcp_access_tokens").insert(tokenRow(A, "guard-person-1"));
    expect(ins.error).toBeNull();
    const up = await pA.from("mcp_access_tokens").update({ revoked_at: new Date().toISOString() }).eq("token_hash", "guard-person-1").select("id");
    expect((up.data ?? []).length).toBe(1);
    const del = await pA.from("mcp_access_tokens").delete().eq("token_hash", "guard-person-1").select("id");
    expect((del.data ?? []).length).toBe(1);
    const code = await pA.from("mcp_oauth_codes").insert(codeRow(A, "guard-person-code"));
    expect(code.error).toBeNull();
    // (the first file gives a person no update or delete rule on codes at all: the server's service key spends and clears them)
    expect(((await pA.from("mcp_oauth_codes").select("code_hash").eq("code_hash", "guard-person-code")).data ?? []).length).toBe(1);
    await service.from("mcp_oauth_codes").delete().eq("code_hash", "guard-person-code");
  });
  it("the other person's browser session works too, and neither can touch the other's rows", async () => {
    expect((await pB.from("mcp_access_tokens").insert(tokenRow(B, "guard-person-b"))).error).toBeNull();
    expect((await pB.from("mcp_access_tokens").insert(tokenRow(A, "guard-person-b-for-a"))).error, "the row rule still refuses a row for someone else").not.toBeNull();
    const up = await pB.from("mcp_access_tokens").update({ revoked_at: new Date().toISOString() }).eq("token_hash", "guard-a-1").select("id");
    expect((up.data ?? []).length).toBe(0);
  });
  it("the server's service key still makes, changes and deletes them (the app's own sign-in code)", async () => {
    expect((await service.from("mcp_access_tokens").insert(tokenRow(A, "guard-service-1"))).error).toBeNull();
    const up = await service.from("mcp_access_tokens").update({ revoked_at: new Date().toISOString() }).eq("token_hash", "guard-service-1").select("id");
    expect((up.data ?? []).length).toBe(1);
    expect((await service.from("mcp_oauth_codes").insert(codeRow(A, "guard-service-code"))).error).toBeNull();
    const del = await service.from("mcp_oauth_codes").delete().eq("code_hash", "guard-service-code").select("id");
    expect((del.data ?? []).length).toBe(1);
    await service.from("mcp_access_tokens").delete().eq("token_hash", "guard-service-1");
  });
});

describe("what counts as a connector session", () => {
  const sessionWith = (extra: Record<string, unknown>) => rest(signJwt(SECRET, { sub: A, role: "authenticated", ...extra }));
  it("the claim as the text 'true' counts too (a client cannot dodge it by the way the value is written)", async () => {
    const r = await sessionWith({ ulm_connector: "true" }).from("mcp_access_tokens").insert(tokenRow(A, "guard-claim-text"));
    expect(r.error).not.toBeNull();
  });
  it("a session whose claim is false or absent is a person's own session (allowed)", async () => {
    const r = await sessionWith({ ulm_connector: false }).from("mcp_access_tokens").insert(tokenRow(A, "guard-claim-false"));
    expect(r.error).toBeNull();
    await service.from("mcp_access_tokens").delete().eq("token_hash", "guard-claim-false");
  });
});
