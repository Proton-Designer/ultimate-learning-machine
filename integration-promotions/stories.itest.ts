/**
 * Audio stories (card F5, database file 20261203000300) on a local throwaway database, as TWO different people, a connector session and a signed-out visitor
 * (scripts/test-promotions.sh).
 *
 * REAL: the database (row rules, foreign keys, limits), PostgREST, the app's own reading, writing, listing and story-making code called with each caller's own
 * database client. FAKE: only the AI request (no AI call); what would have been sent is kept and looked at.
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
let next: { title: string; story: string } | null = null;
vi.mock("@/lib/ai/gateway", () => ({
  gatewayChat: async (_c: unknown, user: string, _f: string, messages: { content: string }[]) => {
    sent.push(messages.map((m) => m.content).join("\n"));
    return { ok: true, content: JSON.stringify(next ?? { title: `story for ${user.slice(0, 1)}`, story: `${"Once upon a time. ".repeat(40)}` }) };
  },
}));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-5555-0000-0000-00000000000a";
const B = "bbbbbbbb-5555-0000-0000-00000000000b";
const id = (who: "a" | "b", k: number) => `${k.toString(16).padStart(8, "0")}-5555-4000-8000-0000000000${who}1`;
const FILE = "supabase/migrations/20261203000300_lesson_stories.sql";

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
let store: typeof import("@/lib/self-mastery/stories/store");
let stories: typeof import("@/lib/self-mastery/stories/story");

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
const count = () => psql(`select count(*) from public.lesson_stories where user_id in ('${A}','${B}')`);
const own = { title: "kept", story: "kept story" };

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@story.test'), ('${B}', 'b@story.test')`);
  seed(A, "a");
  seed(B, "b");
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  connectorA = client({ sub: A, role: "authenticated", ulm_connector: "true" });
  anon = client({ role: "anon" });
  store = await import("@/lib/self-mastery/stories/store");
  stories = await import("@/lib/self-mastery/stories/story");
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});
beforeEach(() => {
  sent.length = 0;
});

describe("stories, as two people", () => {
  it("a story is made from the person's own lesson only, saved once per lesson", async () => {
    expect(await stories.makeStory(dbA, A, id("a", 10))).toMatchObject({ status: "made", story: { title: "story for a" } });
    expect(await stories.makeStory(dbB, B, id("b", 10))).toMatchObject({ status: "made", story: { title: "story for b" } });
    expect(sent[0]).toContain("Lesson 10 amark");
    expect(sent[0]).not.toContain("bmark");
    expect(sent[1]).not.toContain("amark");
    await stories.makeStory(dbA, A, id("a", 10));
    expect(count()).toBe("2");
  });

  it("another person's lesson, an archived one, one in a binned or unfinished book: no such lesson, nothing sent", async () => {
    for (const lesson of [id("b", 10), id("a", 12), id("a", 13), id("a", 14)]) expect(await stories.makeStory(dbA, A, lesson)).toEqual({ status: "blocked", blocker: "no_lesson" });
    expect(sent).toEqual([]);
  });

  it("the list: only usable lessons' stories, newest first, with the book's name", async () => {
    for (const k of [11, 12, 13, 14]) await store.saveStory(dbA, A, id("a", k), { title: `s${k}`, story: "text" });
    const out = await store.listStories(dbA, A);
    expect(out.stories.map((s) => [s.title, s.bookTitle])).toEqual([["s11", "Two a"], ["story for a", "One a"]]);
    expect(out.more).toBe(false);
    psql(`update public.books set deleted_at = now() where id = '${id("a", 2)}'`);
    expect((await store.listStories(dbA, A)).stories.map((s) => s.title)).toEqual(["story for a"]);
    psql(`update public.books set deleted_at = null where id = '${id("a", 2)}'`);
  });

  it("nobody reads, changes or removes another person's rows, even asking for their id", async () => {
    expect((await store.listStories(dbB, A)).stories).toEqual([]);
    expect((await store.loadStories(dbB, A, [id("a", 10)])).stories.size).toBe(0);
    expect((await dbB.from("lesson_stories").select("*")).data?.map((r) => r.user_id)).toEqual([B]);
    expect((await dbB.from("lesson_stories").update({ story: "taken" }).eq("user_id", A).select()).data).toEqual([]);
    await store.removeStory(dbB, A, id("a", 10));
    await expect(store.saveStory(dbB, A, id("a", 10), { title: "taken", story: "taken" })).rejects.toMatchObject({ code: "42501" });
    expect((await dbB.from("lesson_stories").update({ user_id: A }).eq("user_id", B)).error?.code).toBe("42501");
    expect(psql(`select title from public.lesson_stories where user_id = '${A}' and lesson_id = '${id("a", 10)}'`)).toBe("story for a");
  });

  it("a story cannot hang on another person's lesson, not even with the server key", async () => {
    await expect(store.saveStory(dbB, B, id("a", 11), own)).rejects.toMatchObject({ code: "23503" });
    expect(() => psql(`insert into public.lesson_stories (user_id, lesson_id, title, story) values ('${B}', '${id("a", 11)}', 't', 's')`)).toThrow(/lesson_stories_lesson_fkey/);
  });

  it("a connector session of the same person sees nothing and changes nothing", async () => {
    const before = count();
    expect((await connectorA.from("lesson_stories").select("*")).data).toEqual([]);
    expect((await store.listStories(connectorA, A)).stories).toEqual([]);
    await expect(store.saveStory(connectorA, A, id("a", 10), own)).rejects.toMatchObject({ code: "42501" });
    expect((await connectorA.from("lesson_stories").update({ story: "by an app" }).eq("user_id", A).select()).data).toEqual([]);
    await store.removeStory(connectorA, A, id("a", 10));
    expect(count()).toBe(before);
    expect(psql(`select count(*) from public.lesson_stories where story = 'by an app'`)).toBe("0");
    // a plain insert too (not only the app's save-or-replace): on a lesson of theirs made free for it, then put back
    psql(`delete from public.lesson_stories where user_id = '${A}' and lesson_id = '${id("a", 11)}'`);
    expect((await connectorA.from("lesson_stories").insert({ user_id: A, lesson_id: id("a", 11), title: "t", story: "by an app" })).error?.code).toBe("42501");
    psql(`insert into public.lesson_stories (user_id, lesson_id, title, story) values ('${A}', '${id("a", 11)}', 's11', 'text')`);
  });

  it("a signed-out visitor has no rights at all", async () => {
    expect((await anon.from("lesson_stories").select("*")).error?.code).toBe("42501");
    expect((await anon.from("lesson_stories").delete().eq("user_id", A)).error?.code).toBe("42501");
    expect((await anon.from("lesson_stories").insert({ user_id: A, lesson_id: id("a", 10), title: "t", story: "s" })).error?.code).toBe("42501");
    expect(psql(`select count(*) from information_schema.role_table_grants where grantee = 'anon' and table_name = 'lesson_stories'`)).toBe("0");
  });

  it("the limits hold in the database too", async () => {
    for (const bad of [{ title: " ", story: "s" }, { title: "t".repeat(201), story: "s" }, { title: "t", story: " " }, { title: "t", story: "s".repeat(4001) }]) {
      await expect(store.saveStory(dbA, A, id("a", 10), bad)).rejects.toMatchObject({ code: "23514" });
    }
    await store.saveStory(dbA, A, id("a", 10), { title: "t".repeat(200), story: "s".repeat(4000) });
  });

  it("an answer cut in the middle of an emoji, or carrying half of one, is really saved: the paid answer is not lost", async () => {
    await expect(store.saveStory(dbA, A, id("a", 10), { title: "t", story: "half \ud83d" })).rejects.toBeTruthy(); // why: the database refuses half a character
    const start = "word ".repeat(200);
    const endless = `${start}${"x".repeat(3999 - start.length)}😀 tail`; // the 4000 limit falls inside the emoji
    for (const made of [
      { title: `${"t".repeat(119)}😀`, story: endless },
      { title: "half \ud83d", story: `half \ude00 and a NUL\u0000 ${"word ".repeat(150)}` },
    ]) {
      next = made;
      const out = await stories.makeStory(dbA, A, id("a", 10));
      expect(out.status).toBe("made");
      const kept = (await store.loadStories(dbA, A, [id("a", 10)])).stories.get(id("a", 10));
      expect(kept).toEqual(out.status === "made" ? out.story : null);
      expect(kept!.title.isWellFormed() && kept!.story.isWellFormed()).toBe(true);
    }
    next = null;
  });

  it("applying the file again keeps the rows and the rules", async () => {
    const rules = () => psql(`select string_agg(policyname || ':' || permissive || ':' || cmd, ',' order by policyname) from pg_policies where tablename = 'lesson_stories'`);
    const before = [count(), rules()];
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(FILE), stdio: ["pipe", "pipe", "pipe"] });
    expect([count(), rules()]).toEqual(before);
    expect(before[1]).toBe("lesson_stories_no_connector:RESTRICTIVE:ALL,lesson_stories_own_row:PERMISSIVE:ALL");
  });

  it("a story goes with its lesson and with its book; all go with the account", async () => {
    // A has stories on lessons 10 to 14; B one on lesson 10
    expect(count()).toBe("6");
    psql(`delete from public.lessons where id = '${id("a", 10)}'`);
    expect(count()).toBe("5");
    psql(`delete from public.books where id = '${id("a", 2)}'`);
    expect(count()).toBe("4");
    psql(`select public.purge_user_data('${A}'::uuid)`);
    expect(count()).toBe("1");
  });
});
