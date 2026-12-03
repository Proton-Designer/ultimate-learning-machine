/**
 * "More on this idea" (card F17, database file 20261203000800) on a local throwaway database, as TWO different people, a connector session and a signed-out
 * visitor (scripts/test-promotions.sh).
 *
 * REAL: the database (row rules, foreign keys, limits), PostgREST, the app's own reading, writing and making code called with each caller's own database
 * client. FAKE: only the AI request; what would have been sent is kept and looked at.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const sent: string[] = [];
vi.mock("@/lib/ai/gateway", () => ({
  gatewayChat: async (_c: unknown, user: string, _f: string, messages: { content: string }[]) => {
    sent.push(messages.map((m) => m.content).join("\n"));
    return { ok: true, attempts: 1, content: JSON.stringify({ text: `angle for ${user.slice(0, 1)} ${"word ".repeat(60)}` }) };
  },
}));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-9999-0000-0000-00000000000a";
const B = "bbbbbbbb-9999-0000-0000-00000000000b";
const id = (who: "a" | "b", k: number) => `${k.toString(16).padStart(8, "0")}-9999-4000-8000-0000000000${who}1`;
const FILE = "supabase/migrations/20261203000800_lesson_angles.sql";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function psqlAs(user: string, sql: string): string {
  return psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
}
const client = (claims: Record<string, string>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;

let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let connectorA: SupabaseClient<Database>;
let anon: SupabaseClient<Database>;
let server: SupabaseClient<Database>;
let store: typeof import("@/lib/self-mastery/angles/store");
let angles: typeof import("@/lib/self-mastery/angles/make");

/** Lessons 10 (ready book), 11 (second ready book), 12 (archived), 13 (book in the bin), 14 (book still processing). */
function seed(user: string, who: "a" | "b") {
  psqlAs(
    user,
    `insert into public.books (id, title, status) values ('${id(who, 1)}', 'One ${who}', 'ready'), ('${id(who, 2)}', 'Two ${who}', 'ready'), ('${id(who, 3)}', 'Bin ${who}', 'ready'), ('${id(who, 4)}', 'Busy ${who}', 'processing')`,
  );
  for (const [k, book] of [[10, 1], [11, 2], [12, 1], [13, 3], [14, 4]] as const) {
    psqlAs(
      user,
      `insert into public.book_sections (id, book_id, title) values ('${id(who, 100 + k)}', '${id(who, book)}', 'S');
       insert into public.source_chunks (id, book_id, section_id, text) values ('${id(who, 200 + k)}', '${id(who, book)}', '${id(who, 100 + k)}', 't');
       insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, provenance_quote) values ('${id(who, k)}', '${id(who, book)}', '${id(who, 100 + k)}', '${id(who, 200 + k)}', 'Lesson ${k} ${who}mark', 'Claim ${who}mark', 'quote ${who}mark')`,
    );
  }
  psql(`update public.lessons set status = 'archived' where id = '${id(who, 12)}'`);
  psql(`update public.books set deleted_at = now() where id = '${id(who, 3)}'`);
}
const count = () => psql(`select count(*) from public.lesson_angles where user_id in ('${A}','${B}')`);
const text = (t: string) => ({ kind: "analogy" as const, text: t });

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@angle.test'), ('${B}', 'b@angle.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  seed(A, "a");
  seed(B, "b");
  psqlAs(A, `insert into public.user_context (user_id, role) values ('${A}', 'runs a bakery amark')`);
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  connectorA = client({ sub: A, role: "authenticated", ulm_connector: "true" });
  anon = client({ role: "anon" });
  server = client({ role: "service_role" });
  store = await import("@/lib/self-mastery/angles/store");
  angles = await import("@/lib/self-mastery/angles/make");
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});
beforeEach(() => {
  sent.length = 0;
});

describe("more on an idea, as two people", () => {
  it("is written from the person's own lesson and About you only, one row per lesson and kind", async () => {
    expect(await angles.makeAngle(dbA, A, id("a", 10), "analogy")).toMatchObject({ status: "made", angle: { kind: "analogy" } });
    expect(await angles.makeAngle(dbB, B, id("b", 10), "analogy")).toMatchObject({ status: "made" });
    expect(sent[0]).toContain("Lesson 10 amark");
    expect(sent[0]).toContain("runs a bakery amark");
    expect(sent[0]).not.toContain("bmark");
    expect(sent[1]).not.toContain("amark");
    await angles.makeAngle(dbA, A, id("a", 10), "analogy");
    await angles.makeAngle(dbA, A, id("a", 10), "limits");
    expect(count()).toBe("3");
    expect(Object.keys((await store.loadAngles(dbA, A, [id("a", 10)])).angles.get(id("a", 10))!).sort()).toEqual(["analogy", "limits"]);
  });

  it("another person's lesson, an archived one, one in a binned or unfinished book: no such lesson, nothing sent", async () => {
    for (const lesson of [id("b", 10), id("a", 12), id("a", 13), id("a", 14)]) expect(await angles.makeAngle(dbA, A, lesson, "analogy")).toEqual({ status: "blocked", blocker: "no_lesson" });
    expect(sent).toEqual([]);
  });

  it("nobody reads, changes or removes another person's rows, even asking for their id", async () => {
    expect((await store.loadAngles(dbB, A, [id("a", 10)])).angles.size).toBe(0);
    expect((await dbB.from("lesson_angles").select("*")).data?.map((r) => r.user_id)).toEqual([B]);
    expect((await dbB.from("lesson_angles").update({ content: { text: "taken" } }).eq("user_id", A).select()).data).toEqual([]);
    await store.removeAngle(dbB, A, id("a", 10), "analogy");
    await expect(store.saveAngle(dbB, A, id("a", 11), text("taken"))).rejects.toMatchObject({ code: "42501" });
    expect((await dbB.from("lesson_angles").update({ user_id: A }).eq("user_id", B)).error?.code).toBe("42501");
    expect(count()).toBe("3");
  });

  it("the app's own reading asks for the person's rows, also where no row rule would hold it back (the server key)", async () => {
    expect((await store.loadAngles(server, B, [id("a", 10), id("b", 10)])).angles.has(id("a", 10))).toBe(false);
    expect((await store.loadAngles(server, A, [id("a", 10)])).angles.has(id("a", 10))).toBe(true);
  });

  it("a row cannot hang on another person's lesson, not even with the server key", async () => {
    await expect(store.saveAngle(dbB, B, id("a", 11), text("x"))).rejects.toMatchObject({ code: "23503" });
    expect(() => psql(`insert into public.lesson_angles (user_id, lesson_id, kind, content) values ('${B}', '${id("a", 11)}', 'analogy', '{"text":"x"}')`)).toThrow(/lesson_angles_lesson_fkey/);
  });

  it("a connector session of the same person sees nothing and changes nothing", async () => {
    expect((await connectorA.from("lesson_angles").select("*")).data).toEqual([]);
    await expect(store.saveAngle(connectorA, A, id("a", 10), text("by an app"))).rejects.toMatchObject({ code: "42501" });
    expect((await connectorA.from("lesson_angles").insert({ user_id: A, lesson_id: id("a", 11), kind: "analogy", content: { text: "by an app" } })).error?.code).toBe("42501");
    expect((await connectorA.from("lesson_angles").update({ content: { text: "by an app" } }).eq("user_id", A).select()).data).toEqual([]);
    await store.removeAngle(connectorA, A, id("a", 10), "analogy");
    expect(count()).toBe("3");
    expect(psql(`select count(*) from public.lesson_angles where content::text like '%by an app%'`)).toBe("0");
  });

  it("a signed-out visitor has no rights at all", async () => {
    expect((await anon.from("lesson_angles").select("*")).error?.code).toBe("42501");
    expect((await anon.from("lesson_angles").delete().eq("user_id", A)).error?.code).toBe("42501");
    expect((await anon.from("lesson_angles").insert({ user_id: A, lesson_id: id("a", 10), kind: "example", content: { text: "s" } })).error?.code).toBe("42501");
    expect(psql(`select count(*) from information_schema.role_table_grants where grantee = 'anon' and table_name = 'lesson_angles'`)).toBe("0");
  });

  it("the database holds the kinds and the size itself", async () => {
    expect((await dbA.from("lesson_angles").insert({ user_id: A, lesson_id: id("a", 11), kind: "poem", content: { text: "x" } })).error?.code).toBe("23514");
    expect((await dbA.from("lesson_angles").insert({ user_id: A, lesson_id: id("a", 11), kind: "full", content: ["x"] })).error?.code).toBe("23514");
    await expect(store.saveAngle(dbA, A, id("a", 11), text("x".repeat(20000)))).rejects.toMatchObject({ code: "23514" });
    await store.saveAngle(dbA, A, id("a", 11), text("x".repeat(15000)));
  });

  it("applying the file again keeps the rows and the rules", () => {
    const rules = () => psql(`select string_agg(policyname || ':' || permissive || ':' || cmd, ',' order by policyname) from pg_policies where tablename = 'lesson_angles'`);
    const before = [count(), rules()];
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(FILE), stdio: ["pipe", "pipe", "pipe"] });
    expect([count(), rules()]).toEqual(before);
    expect(before[1]).toBe("lesson_angles_no_connector:RESTRICTIVE:ALL,lesson_angles_own_row:PERMISSIVE:ALL");
  });

  it("goes with its lesson and with its book; all go with the account, and only that account's", async () => {
    // A: two kinds on lesson 10, one on lesson 11 (the second book); B: one
    expect(count()).toBe("4");
    psql(`delete from public.lessons where id = '${id("a", 10)}'`);
    expect(count()).toBe("2");
    psql(`delete from public.books where id = '${id("a", 2)}'`);
    expect(count()).toBe("1");
    await store.saveAngle(dbA, A, id("a", 12), text("x"));
    psql(`select public.purge_user_data('${A}'::uuid)`);
    expect(count()).toBe("1");
  });
});
