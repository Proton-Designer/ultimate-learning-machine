/**
 * Connector sessions cannot change a person's AI key, AI choice, settings, profile or push addresses, and cannot read the AI key rows or the
 * push addresses (card 14c1), on a LOCAL throwaway database (scripts/test-connector-login.sh), as three different people.
 *
 * REAL: the database with every migration file (this card's is `20261202000400_connector_session_guard_more.sql`), PostgREST, and the app's own
 * `mintSessionJwt` (which adds the claim the policies read). A person's OWN browser session is signed here without the claim; the server's
 * service key is signed as role service_role.
 *
 * Person A and person B each have one row in every table. Person C has none: the connector's INSERT is tried for C, so that a refusal can only come
 * from the new policy (for A a second row would also collide with the table's key).
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signJwt } from "../integration/fake-services";

const CONTAINER = process.env.ULM_CN_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_CN_REST_PORT ?? 0);
const SECRET = process.env.ULM_CN_JWT_SECRET ?? "";
const A = "aaaaaaaa-6666-0000-0000-0000000000a1";
const B = "bbbbbbbb-6666-0000-0000-0000000000b1";
const C = "cccccccc-6666-0000-0000-0000000000c1";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
}
const count = (sql: string) => Number(psql(sql));
const rest = (jwt: string) => new PostgrestClient(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${jwt}` } }) as unknown as SupabaseClient;

let cA: SupabaseClient; // the connector's session for A (minted by the app, carries the claim)
let cB: SupabaseClient;
let cC: SupabaseClient;
let pA: SupabaseClient; // A's own browser session (no claim)
let pB: SupabaseClient;
let pC: SupabaseClient;
let service: SupabaseClient;

type Spec = {
  table: string;
  /** true: the connector's SELECT is refused too (it sees no row at all) */
  readRefused: boolean;
  /** a row for person `u`, as the client sends it */
  row: (u: string, tag: string) => Record<string, unknown>;
  /** a change the connector would like to make, and how to see in the database whether it happened */
  change: Record<string, unknown>;
  changed: (u: string) => string;
  /** the same change by the person themselves (a different value, so the test can tell the two apart) */
  ownChange: Record<string, unknown>;
  ownChanged: (u: string) => string;
  /** the column that names one row of this person */
  keyColumn: string;
  keyOf: (u: string) => string;
};

const SPECS: Spec[] = [
  {
    table: "user_api_keys",
    readRefused: true,
    row: (u, tag) => ({ user_id: u, provider: "anthropic", encrypted_key: `enc-${tag}`, key_last4: "wxyz" }),
    change: { encrypted_key: "ATTACKER-KEY" },
    changed: (u) => `select count(*) from public.user_api_keys where user_id = '${u}' and encrypted_key = 'ATTACKER-KEY'`,
    ownChange: { encrypted_key: "OWN-NEW-KEY" },
    ownChanged: (u) => `select count(*) from public.user_api_keys where user_id = '${u}' and encrypted_key = 'OWN-NEW-KEY'`,
    keyColumn: "provider",
    keyOf: () => "anthropic",
  },
  {
    table: "user_ai_preferences",
    readRefused: false,
    row: (u) => ({ user_id: u, provider: "openai", model_tier: "capable" }),
    change: { provider: "xai" },
    changed: (u) => `select count(*) from public.user_ai_preferences where user_id = '${u}' and provider = 'xai'`,
    ownChange: { provider: "google" },
    ownChanged: (u) => `select count(*) from public.user_ai_preferences where user_id = '${u}' and provider = 'google'`,
    keyColumn: "user_id",
    keyOf: (u) => u,
  },
  {
    table: "user_settings",
    readRefused: false,
    row: (u) => ({ user_id: u, daily_new_limit: 7 }),
    change: { notification_enabled: false, daily_new_limit: 0 },
    changed: (u) => `select count(*) from public.user_settings where user_id = '${u}' and daily_new_limit = 0`,
    ownChange: { daily_new_limit: 11 },
    ownChanged: (u) => `select count(*) from public.user_settings where user_id = '${u}' and daily_new_limit = 11`,
    keyColumn: "user_id",
    keyOf: (u) => u,
  },
  {
    table: "profiles",
    readRefused: false,
    row: (u) => ({ user_id: u, display_name: "someone", timezone: "Europe/Paris" }),
    change: { timezone: "Pacific/Kiritimati", ai_monthly_spend_cap_usd: 99999 },
    changed: (u) => `select count(*) from public.profiles where user_id = '${u}' and timezone = 'Pacific/Kiritimati'`,
    ownChange: { timezone: "Asia/Tokyo" },
    ownChanged: (u) => `select count(*) from public.profiles where user_id = '${u}' and timezone = 'Asia/Tokyo'`,
    keyColumn: "user_id",
    keyOf: (u) => u,
  },
  {
    table: "push_subscriptions",
    readRefused: true,
    row: (u, tag) => ({ user_id: u, endpoint: `https://push.example.test/${tag}`, p256dh: "k", auth_key: "a" }),
    change: { endpoint: "https://attacker.example.test/steal" },
    changed: (u) => `select count(*) from public.push_subscriptions where user_id = '${u}' and endpoint = 'https://attacker.example.test/steal'`,
    ownChange: { endpoint: "https://push.example.test/own-moved" },
    ownChanged: (u) => `select count(*) from public.push_subscriptions where user_id = '${u}' and endpoint = 'https://push.example.test/own-moved'`,
    keyColumn: "user_id",
    keyOf: (u) => u,
  },
];

const rows = (table: string, user: string) => count(`select count(*) from public.${table} where user_id = '${user}'`);
const seedSql = (s: Spec, u: string, tag: string) => {
  const r = s.row(u, tag);
  const cols = Object.keys(r);
  return `insert into public.${s.table} (${cols.join(", ")}) values (${cols.map((c) => `'${String(r[c]).replace(/'/g, "''")}'`).join(", ")})`;
};

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-connector-login.sh").not.toBe("");
  Object.assign(process.env, { SUPABASE_LEGACY_JWT_SECRET: SECRET, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${PORT}`, NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-only-public-key" });
  const { mintSessionJwt } = await import("@/lib/mcp/session");
  psql(`insert into auth.users (id, aud, role, email) values ('${A}', 'authenticated', 'authenticated', 'gma@test.invalid'), ('${B}', 'authenticated', 'authenticated', 'gmb@test.invalid'), ('${C}', 'authenticated', 'authenticated', 'gmc@test.invalid')`);
  // whatever a sign-up trigger may have made: start from a known state (A and B one row each in every table, C none)
  for (const s of SPECS) psql(`delete from public.${s.table} where user_id in ('${A}', '${B}', '${C}')`);
  for (const s of SPECS) {
    psql(seedSql(s, A, "a"));
    psql(seedSql(s, B, "b"));
  }
  cA = rest(await mintSessionJwt(A));
  cB = rest(await mintSessionJwt(B));
  cC = rest(await mintSessionJwt(C));
  pA = rest(signJwt(SECRET, { sub: A, role: "authenticated" }));
  pB = rest(signJwt(SECRET, { sub: B, role: "authenticated" }));
  pC = rest(signJwt(SECRET, { sub: C, role: "authenticated" }));
  service = rest(signJwt(SECRET, { role: "service_role" }));
});
afterAll(() => {
  if (CONTAINER) psql(`delete from auth.users where id in ('${A}', '${B}', '${C}')`);
});

describe("the database file: one restrictive policy for each command that is refused, none for the others", () => {
  it.each(SPECS)("$table", (s) => {
    const refused = s.readRefused ? ["INSERT", "UPDATE", "DELETE", "SELECT"] : ["INSERT", "UPDATE", "DELETE"];
    for (const cmd of ["INSERT", "UPDATE", "DELETE", "SELECT"]) {
      const n = count(`select count(*) from pg_policies where schemaname = 'public' and tablename = '${s.table}' and permissive = 'RESTRICTIVE' and cmd = '${cmd}' and roles = '{authenticated}'`);
      expect(n, `${s.table} ${cmd}`).toBe(refused.includes(cmd) ? 1 : 0);
    }
    // no policy that covers every command at once (it would also refuse the reads that must stay)
    expect(count(`select count(*) from pg_policies where schemaname = 'public' and tablename = '${s.table}' and permissive = 'RESTRICTIVE' and cmd = 'ALL'`)).toBe(0);
  });
});

describe("a connector session (the app's own minted one) cannot write these tables", () => {
  it.each(SPECS)("$table: cannot add a row (tried for a person with none)", async (s) => {
    const before = rows(s.table, C);
    const r = await cC.from(s.table).insert(s.row(C, "evil"));
    expect(r.error, "the insert is refused").not.toBeNull();
    expect(rows(s.table, C)).toBe(before);
  });
  it.each(SPECS)("$table: cannot change its own person's row (the change reaches no row and the database is untouched)", async (s) => {
    const up = await cA.from(s.table).update(s.change).eq(s.keyColumn, s.keyOf(A)).eq("user_id", A).select();
    expect((up.data ?? []).length, "the update reaches no row").toBe(0);
    expect(count(s.changed(A)), "the stored row did not change").toBe(0);
  });
  it.each(SPECS)("$table: cannot delete its own person's row", async (s) => {
    const del = await cA.from(s.table).delete().eq("user_id", A).select();
    expect((del.data ?? []).length, "the delete reaches no row").toBe(0);
    expect(rows(s.table, A)).toBe(1);
  });
  it.each(SPECS)("$table: cannot reach the other person's row either", async (s) => {
    const up = await cA.from(s.table).update(s.change).eq("user_id", B).select();
    expect((up.data ?? []).length).toBe(0);
    expect(count(s.changed(B))).toBe(0);
    expect(rows(s.table, B)).toBe(1);
  });
});

describe("what a connector session may and may not read", () => {
  it.each(SPECS.filter((s) => s.readRefused))("$table: reading is refused (it sees no row, not even its own person's)", async (s) => {
    expect(rows(s.table, A), "the row exists").toBe(1);
    const r = await cA.from(s.table).select("*");
    expect(r.error).toBeNull();
    expect(r.data ?? [], "no row comes back").toHaveLength(0);
  });
  it.each(SPECS.filter((s) => !s.readRefused))("$table: reading its own person's row still works, and still none of the other person's", async (s) => {
    const r = await cA.from(s.table).select("user_id");
    expect(r.error).toBeNull();
    expect((r.data as { user_id: string }[]).map((x) => x.user_id)).toEqual([A]);
  });
  it("profiles.timezone is readable (the read tools need it to turn dates into the person's day)", async () => {
    const r = await cA.from("profiles").select("timezone").eq("user_id", A).single();
    expect(r.error).toBeNull();
    expect(r.data).toEqual({ timezone: "Europe/Paris" });
  });
});

describe("normal people and the server work as before", () => {
  it.each(SPECS)("$table: a person's own browser session (no claim) can add, read, change and delete their own row", async (s) => {
    expect((await pC.from(s.table).insert(s.row(C, "own"))).error, "add").toBeNull();
    const read = await pC.from(s.table).select("user_id");
    expect((read.data ?? []).length, "read").toBe(1);
    const up = await pC.from(s.table).update(s.ownChange).eq("user_id", C).select();
    expect((up.data ?? []).length, "change").toBe(1);
    expect(count(s.ownChanged(C))).toBe(1);
    // the other person cannot touch it (the table's own row rule is still there)
    const other = await pB.from(s.table).update(s.change).eq("user_id", C).select();
    expect((other.data ?? []).length).toBe(0);
    const otherDel = await pB.from(s.table).delete().eq("user_id", C).select();
    expect((otherDel.data ?? []).length).toBe(0);
    expect((await pC.from(s.table).insert(s.row(A, "for-a"))).error, "a row for someone else is still refused").not.toBeNull();
    const del = await pC.from(s.table).delete().eq("user_id", C).select();
    expect((del.data ?? []).length, "delete").toBe(1);
    expect(rows(s.table, C)).toBe(0);
  });
  it.each(SPECS)("$table: the server's service key still adds, changes and deletes rows", async (s) => {
    expect((await service.from(s.table).insert(s.row(C, "svc"))).error).toBeNull();
    const up = await service.from(s.table).update(s.ownChange).eq("user_id", C).select();
    expect((up.data ?? []).length).toBe(1);
    const read = await service.from(s.table).select("user_id").eq("user_id", C);
    expect((read.data ?? []).length).toBe(1);
    const del = await service.from(s.table).delete().eq("user_id", C).select();
    expect((del.data ?? []).length).toBe(1);
  });
});

describe("what counts as a connector session", () => {
  const sessionWith = (extra: Record<string, unknown>) => rest(signJwt(SECRET, { sub: C, role: "authenticated", ...extra }));
  it("the claim as the text 'true' counts too (a client cannot dodge it by the way the value is written)", async () => {
    for (const s of SPECS) {
      const r = await sessionWith({ ulm_connector: "true" }).from(s.table).insert(s.row(C, "text-true"));
      expect(r.error, s.table).not.toBeNull();
    }
    expect(rows("user_api_keys", C)).toBe(0);
  });
  it("a session whose claim is false is a person's own session (allowed)", async () => {
    for (const s of SPECS) {
      const r = await sessionWith({ ulm_connector: false }).from(s.table).insert(s.row(C, "claim-false"));
      expect(r.error, s.table).toBeNull();
      await service.from(s.table).delete().eq("user_id", C);
    }
  });
});

describe("known effect: functions that add the caller's settings row", () => {
  // public.start_session and public.submit_review (security invoker) do `insert into user_settings ... on conflict do nothing`. A connector session
  // that calls them is refused by the new insert rule even when the row exists; the person's own session is not. This is what RUN/card14c1-notes.md says.
  it("start_session works for the person's own session and is refused for a connector session", async () => {
    const own = await pA.rpc("start_session", { p_local_date: "2026-12-02" });
    expect(own.error, "own session").toBeNull();
    const conn = await cA.rpc("start_session", { p_local_date: "2026-12-03" });
    expect(conn.error, "connector session").not.toBeNull();
    expect(conn.error?.message ?? "").toMatch(/row-level security|user_settings/i);
  });
});
