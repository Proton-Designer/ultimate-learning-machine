/**
 * Goals of books (card F24, database file 20261203000900) on a local throwaway database, as TWO people, a connector session and a signed-out visitor.
 * REAL: the database and the app's own reading and writing code, each called with that caller's own database client.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signJwt } from "../integration/fake-services";
import { listGoals, setGoal } from "@/lib/self-mastery/goals/store";
import type { Database } from "@/lib/supabase/database.types";

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-9999-0000-0000-00000000000a";
const B = "bbbbbbbb-9999-0000-0000-00000000000b";
const FILE = "supabase/migrations/20261203000900_book_goals.sql";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
const claimsOf = (user: string) => `set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true)`;
const psqlAs = (user: string, sql: string) => psql(`begin; ${claimsOf(user)}; ${sql}; commit;`);
const client = (claims: Record<string, string>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;


let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let connectorA: SupabaseClient<Database>;
let anon: SupabaseClient<Database>;
let server: SupabaseClient<Database>;

function book(user: string) {
  const id = randomUUID();
  psqlAs(user, `insert into public.books (id, title, status) values ('${id}', 'Book', 'ready')`);
  return id;
}
const rows = () => psql(`select coalesce(string_agg(user_id::text || book_id::text || goal, ',' order by user_id, book_id), '-') from public.book_goals where user_id in ('${A}', '${B}')`);

beforeAll(() => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@goals.test'), ('${B}', 'b@goals.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  connectorA = client({ sub: A, role: "authenticated", ulm_connector: "true" });
  anon = client({ role: "anon" });
  server = client({ role: "service_role" });
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("goals", () => {
  it("a goal is set, changed and removed; a deleted book's goal is not listed", async () => {
    const b = book(A);
    await setGoal(dbA, A, b, "Charisma");
    await setGoal(dbA, A, b, "Calm");
    expect(await listGoals(dbA, A)).toEqual({ available: true, goals: [{ bookId: b, goal: "Calm" }] });
    psql(`update public.books set deleted_at = now() where id = '${b}'`);
    expect((await listGoals(dbA, A)).goals).toEqual([]);
    psql(`update public.books set deleted_at = null where id = '${b}'`);
    await setGoal(dbA, A, b, null);
    expect((await listGoals(dbA, A)).goals).toEqual([]);
  });

  it("another person sees, changes, removes and adds nothing, not even for the other's book", async () => {
    const b = book(A);
    await setGoal(dbA, A, b, "Calm");
    const before = rows();
    expect((await dbB.from("book_goals").select("*")).data).toEqual([]);
    expect((await listGoals(dbB, A)).goals).toEqual([]);
    await dbB.from("book_goals").update({ goal: "B was here" }).eq("book_id", b);
    await dbB.from("book_goals").delete().eq("book_id", b);
    await expect(setGoal(dbB, A, b, "x")).rejects.toMatchObject({ code: "42501" });
    await expect(setGoal(dbB, B, b, "x")).rejects.toMatchObject({ code: "23503" });
    expect(rows()).toBe(before);
    await setGoal(dbA, A, b, null);
  });

  it("not even the server key can set a goal of one person on another's book", async () => {
    expect((await server.from("book_goals").insert({ user_id: B, book_id: book(A), goal: "x" })).error?.code).toBe("23503");
  });

  it("only the goal can change; an empty or endless one is refused", async () => {
    const b = book(A);
    await setGoal(dbA, A, b, "Calm");
    expect((await dbA.from("book_goals").update({ book_id: book(A) }).eq("book_id", b)).error?.code).toBe("42501");
    for (const bad of ["   ", "x".repeat(41)]) await expect(setGoal(dbA, A, b, bad)).rejects.toMatchObject({ code: "23514" });
    await setGoal(dbA, A, b, null);
  });

  it("a connector session and a signed-out visitor can neither read nor write", async () => {
    const b = book(A);
    await setGoal(dbA, A, b, "Calm");
    const before = rows();
    expect((await connectorA.from("book_goals").select("*")).data).toEqual([]);
    expect((await connectorA.from("book_goals").insert({ user_id: A, book_id: book(A), goal: "x" })).error?.code).toBe("42501");
    await connectorA.from("book_goals").update({ goal: "x" }).eq("book_id", b);
    await connectorA.from("book_goals").delete().eq("book_id", b);
    expect((await anon.from("book_goals").select("*")).error?.code).toBe("42501");
    expect((await anon.from("book_goals").insert({ user_id: A, book_id: b, goal: "x" })).error?.code).toBe("42501");
    expect(rows()).toBe(before);
  });

  it("goes with the book and with the account, and the file can be applied again", async () => {
    const b = book(A);
    await setGoal(dbA, A, b, "Calm");
    psql(`delete from public.books where id = '${b}'`);
    expect(psql(`select count(*) from public.book_goals where book_id = '${b}'`)).toBe("0");
    await setGoal(dbB, B, book(B), "Kept");
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(FILE, "utf8"), stdio: ["pipe", "ignore", "pipe"] });
    expect((await listGoals(dbB, B)).goals).toHaveLength(1);
    psql(`select public.purge_user_data('${B}'::uuid)`);
    expect(psql(`select count(*) from public.book_goals where user_id = '${B}'`)).toBe("0");
  });
});
