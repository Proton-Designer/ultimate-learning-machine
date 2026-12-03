/**
 * "About you" and lesson examples (card F4, database file 20261203000200) on a local throwaway database, as TWO different people, a connector session and a
 * signed-out visitor (scripts/test-promotions.sh).
 *
 * REAL: the database (row rules, foreign keys, limits), PostgREST, the app's own reading, writing and example-making code called with each caller's own database
 * client. FAKE: only the AI request (no AI call); what would have been sent is kept and looked at.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const sent: string[] = [];
/** What the fake AI answers next, when a test sets it. */
let next: string | null = null;
vi.mock("@/lib/ai/gateway", () => ({
  gatewayChat: async (_c: unknown, user: string, _f: string, messages: { content: string }[]) => {
    sent.push(messages.map((m) => m.content).join("\n"));
    return { ok: true, content: JSON.stringify({ example: next ?? `made for ${user.slice(0, 1)}` }) };
  },
}));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-4444-0000-0000-00000000000a";
const B = "bbbbbbbb-4444-0000-0000-00000000000b";
const id = (who: "a" | "b", k: number) => `${k.toString(16).padStart(8, "0")}-4444-4000-8000-0000000000${who}1`;
const FILE = "supabase/migrations/20261203000200_own_context.sql";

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
let store: typeof import("@/lib/self-mastery/own-context/store");
let example: typeof import("@/lib/self-mastery/own-context/example");

/** Lessons 10 (ready book), 11 (second ready book), 12 (archived), 13 (book in the bin), 14 (book still processing). */
function seed(user: string, who: "a" | "b") {
  psqlAs(
    user,
    `insert into public.books (id, title, status) values ('${id(who, 1)}', 'One', 'ready'), ('${id(who, 2)}', 'Two', 'ready'), ('${id(who, 3)}', 'Bin', 'ready'), ('${id(who, 4)}', 'Busy', 'processing')`,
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
const counts = () => psql(`select (select count(*) from public.user_context where user_id in ('${A}','${B}')) || ':' || (select count(*) from public.lesson_examples where user_id in ('${A}','${B}'))`);

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@own.test'), ('${B}', 'b@own.test')`);
  seed(A, "a");
  seed(B, "b");
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  connectorA = client({ sub: A, role: "authenticated", ulm_connector: "true" });
  anon = client({ role: "anon" });
  store = await import("@/lib/self-mastery/own-context/store");
  example = await import("@/lib/self-mastery/own-context/example");
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});
beforeEach(() => {
  sent.length = 0;
});

describe("About you and examples, as two people", () => {
  it("nothing saved: empty fields, and no request is made", async () => {
    expect(await store.loadAbout(dbA, A)).toEqual({ available: true, about: { role: "", businesses: "", goals: "" } });
    expect(await example.makeExample(dbA, A, id("a", 10))).toEqual({ status: "blocked", blocker: "no_profile" });
    expect(sent).toEqual([]);
  });

  it("each person saves and reads their own", async () => {
    await store.saveAbout(dbA, A, { role: "A-role", businesses: "A-business", goals: "A-goal" });
    await store.saveAbout(dbB, B, { role: "B-role", businesses: "", goals: "" });
    await store.saveAbout(dbA, A, { role: "A-role", businesses: "A-business", goals: "A-goal two" });
    expect(await store.loadAbout(dbA, A)).toMatchObject({ about: { goals: "A-goal two" } });
    expect(await store.loadAbout(dbB, B)).toMatchObject({ about: { role: "B-role" } });
  });

  it("an example: made from the person's own lesson and own words only, saved, and read back", async () => {
    expect(await example.makeExample(dbA, A, id("a", 10))).toEqual({ status: "made", example: "made for a" });
    expect(await example.makeExample(dbB, B, id("b", 10))).toEqual({ status: "made", example: "made for b" });
    expect(sent[0]).toContain("A-role");
    expect(sent[0]).toContain("Lesson 10 amark");
    expect(sent[0]).not.toMatch(/bmark|B-role/);
    expect(sent[1]).not.toMatch(/amark|A-role|A-business/);
    expect(await example.makeExample(dbA, A, id("a", 10))).toMatchObject({ status: "made" });
    expect(psql(`select count(*) from public.lesson_examples where user_id = '${A}'`)).toBe("1");
    expect([...(await store.loadExamples(dbA, A, [id("a", 10), id("a", 11)])).examples]).toEqual([[id("a", 10), "made for a"]]);
  });

  it("another person's lesson, an archived one, one in a binned or unfinished book: no such lesson, nothing sent", async () => {
    for (const lesson of [id("b", 10), id("a", 12), id("a", 13), id("a", 14)]) expect(await example.makeExample(dbA, A, lesson)).toEqual({ status: "blocked", blocker: "no_lesson" });
    expect(sent).toEqual([]);
  });

  it("nobody reads, changes or removes another person's rows, even asking for their id", async () => {
    expect(await store.loadAbout(dbB, A)).toEqual({ available: true, about: { role: "", businesses: "", goals: "" } });
    expect((await store.loadExamples(dbB, A, [id("a", 10)])).examples.size).toBe(0);
    expect((await dbB.from("user_context").select("*")).data?.map((r) => r.user_id)).toEqual([B]);
    expect((await dbB.from("lesson_examples").select("*")).data?.map((r) => r.user_id)).toEqual([B]);
    expect((await dbB.from("user_context").update({ role: "taken" }).eq("user_id", A).select()).data).toEqual([]);
    expect((await dbB.from("lesson_examples").update({ example: "taken" }).eq("user_id", A).select()).data).toEqual([]);
    await store.removeExample(dbB, A, id("a", 10));
    await store.saveAbout(dbB, A, { role: "", businesses: "", goals: "" });
    await expect(store.saveAbout(dbB, A, { role: "taken", businesses: "", goals: "" })).rejects.toMatchObject({ code: "42501" });
    await expect(store.saveExample(dbB, A, id("a", 11), "taken")).rejects.toMatchObject({ code: "42501" });
    // moving an own row onto the other person
    expect((await dbB.from("user_context").update({ user_id: A }).eq("user_id", B)).error?.code).toBe("42501");
    expect(psql(`select role from public.user_context where user_id = '${A}'`)).toBe("A-role");
    expect(psql(`select example from public.lesson_examples where user_id = '${A}'`)).toBe("made for a");
  });

  it("an example cannot hang on another person's lesson, not even with the server key", async () => {
    await expect(store.saveExample(dbB, B, id("a", 11), "on a's lesson")).rejects.toMatchObject({ code: "23503" });
    expect(() => psql(`insert into public.lesson_examples (user_id, lesson_id, example) values ('${B}', '${id("a", 11)}', 'x')`)).toThrow(/lesson_examples_lesson_fkey/);
  });

  it("a connector session of the same person sees nothing and changes nothing", async () => {
    expect((await connectorA.from("user_context").select("*")).data).toEqual([]);
    expect((await connectorA.from("lesson_examples").select("*")).data).toEqual([]);
    expect(await example.makeExample(connectorA, A, id("a", 11))).toEqual({ status: "blocked", blocker: "no_profile" });
    expect(sent).toEqual([]);
    await expect(store.saveExample(connectorA, A, id("a", 11), "by an app")).rejects.toMatchObject({ code: "42501" });
    await expect(store.saveAbout(connectorA, A, { role: "by an app", businesses: "", goals: "" })).rejects.toMatchObject({ code: "42501" });
    expect((await connectorA.from("user_context").update({ role: "by an app" }).eq("user_id", A).select()).data).toEqual([]);
    expect((await connectorA.from("lesson_examples").update({ example: "by an app" }).eq("user_id", A).select()).data).toEqual([]);
    // a plain insert too, on a lesson of theirs that has none yet
    expect((await connectorA.from("lesson_examples").insert({ user_id: A, lesson_id: id("a", 11), example: "by an app" })).error?.code).toBe("42501");
    await store.removeExample(connectorA, A, id("a", 10));
    await store.saveAbout(connectorA, A, { role: "", businesses: "", goals: "" });
    expect(counts()).toBe("2:2");
    expect(psql(`select role from public.user_context where user_id = '${A}'`)).toBe("A-role");
    expect(psql(`select example from public.lesson_examples where user_id = '${A}'`)).toBe("made for a");
  });

  it("a signed-out visitor has no rights at all", async () => {
    for (const table of ["user_context", "lesson_examples"] as const) {
      expect((await anon.from(table).select("*")).error?.code).toBe("42501");
      expect((await anon.from(table).delete().eq("user_id", A)).error?.code).toBe("42501");
    }
    expect((await anon.from("user_context").insert({ user_id: A })).error?.code).toBe("42501");
    expect((await anon.from("lesson_examples").insert({ user_id: A, lesson_id: id("a", 11), example: "x" })).error?.code).toBe("42501");
    expect(psql(`select count(*) from information_schema.role_table_grants where grantee = 'anon' and table_name in ('user_context','lesson_examples')`)).toBe("0");
  });

  it("the limits hold in the database too", async () => {
    for (const row of [{ role: "a".repeat(201) }, { businesses: "a".repeat(1001) }, { goals: "a".repeat(1001) }]) {
      expect((await dbA.from("user_context").update(row).eq("user_id", A)).error?.code).toBe("23514");
    }
    for (const text of ["   ", "a".repeat(2001)]) await expect(store.saveExample(dbA, A, id("a", 11), text)).rejects.toMatchObject({ code: "23514" });
    await store.saveAbout(dbA, A, { role: "a".repeat(200), businesses: "b".repeat(1000), goals: "g".repeat(1000) });
    await store.saveExample(dbA, A, id("a", 11), "e".repeat(2000));
  });

  it("an answer cut in the middle of an emoji, or carrying half of one or a NUL, is really saved: the paid answer is not lost", async () => {
    await expect(store.saveExample(dbA, A, id("a", 11), "half \ud83d")).rejects.toBeTruthy(); // why: the database refuses half a character
    for (const [made, kept] of [
      [`${"a".repeat(1498)}😀${"b".repeat(20)}`, `${"a".repeat(1498)}…`],
      ["half \ud83d of one\u0000, whole 😀", "half \ufffd of one, whole 😀"],
    ]) {
      next = made!;
      expect(await example.makeExample(dbA, A, id("a", 11))).toEqual({ status: "made", example: kept });
      expect((await store.loadExamples(dbA, A, [id("a", 11)])).examples.get(id("a", 11))).toBe(kept);
    }
    next = null;
  });

  it("applying the file again keeps the rows and the rules", async () => {
    const rules = () => psql(`select string_agg(tablename || '.' || policyname || ':' || permissive || ':' || cmd, ',' order by tablename, policyname) from pg_policies where tablename in ('user_context','lesson_examples')`);
    const before = [counts(), rules()];
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(FILE), stdio: ["pipe", "pipe", "pipe"] });
    expect([counts(), rules()]).toEqual(before);
    expect(before[1]).toBe("lesson_examples.lesson_examples_no_connector:RESTRICTIVE:ALL,lesson_examples.lesson_examples_own_row:PERMISSIVE:ALL,user_context.user_context_no_connector:RESTRICTIVE:ALL,user_context.user_context_own_row:PERMISSIVE:ALL");
  });

  it("clearing About you removes the row and leaves the examples; each can be removed", async () => {
    await store.saveAbout(dbA, A, { role: "", businesses: "", goals: "" });
    expect(counts()).toBe("1:3");
    await store.removeExample(dbA, A, id("a", 11));
    expect(counts()).toBe("1:2");
  });

  it("an example goes with its lesson and with its book; everything goes with the account", async () => {
    await store.saveAbout(dbA, A, { role: "back", businesses: "", goals: "" });
    await store.saveExample(dbA, A, id("a", 11), "second");
    psql(`delete from public.lessons where id = '${id("a", 10)}'`);
    expect(counts()).toBe("2:2");
    psql(`delete from public.books where id = '${id("a", 2)}'`);
    expect(counts()).toBe("2:1");
    await store.saveExample(dbA, A, id("a", 12), "third");
    psql(`select public.purge_user_data('${A}'::uuid)`);
    expect(counts()).toBe("1:1");
    expect(psql(`select count(*) from public.lesson_examples where user_id = '${B}'`)).toBe("1");
  });
});
