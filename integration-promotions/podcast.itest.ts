/**
 * Podcast mode (card F8, database file 20261203000500) on a local throwaway database, as TWO different people, a connector session and a signed-out visitor
 * (scripts/test-promotions.sh).
 *
 * REAL: the database (row rules, foreign keys, limits), PostgREST, the app's own reading, writing and part-making code called with each caller's own database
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
let next: { title: string; lines: { speaker: string; text: string }[] } | null = null;
const talk = (title: string, line = "This is one made-up line of a made-up conversation with enough words in it to count for the check today.") => ({ title, lines: Array.from({ length: 10 }, (_, i) => ({ speaker: i % 2 ? "B" : "A", text: line })) });
vi.mock("@/lib/ai/gateway", () => ({
  gatewayChat: async (_c: unknown, user: string, _f: string, messages: { content: string }[]) => {
    sent.push(messages.map((m) => m.content).join("\n"));
    return { ok: true, content: JSON.stringify(next ?? talk(`talk for ${user.slice(0, 1)}`)) };
  },
}));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-8888-0000-0000-00000000000a";
const B = "bbbbbbbb-8888-0000-0000-00000000000b";
const id = (who: "a" | "b", k: number) => `${k.toString(16).padStart(8, "0")}-8888-4000-8000-0000000000${who}1`;
const FILE = "supabase/migrations/20261203000500_podcast_episodes.sql";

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
let store: typeof import("@/lib/self-mastery/podcast/store");
let make: typeof import("@/lib/self-mastery/podcast/make");

/**
 * Book 1 (ready): chapter one holds lessons 10, 11 and the archived 12; chapter two holds 20 to 24. Book 3 is in the bin (lesson 13), book 4 still processing
 * (14), book 5 is ready and names no chapters (30).
 */
function seed(user: string, who: "a" | "b") {
  const book = (n: number, status = "ready") => {
    psqlAs(user, `insert into public.books (id, title, status) values ('${id(who, n)}', 'Book ${n} ${who}', '${status}')`);
    psqlAs(user, `insert into public.source_chunks (id, book_id, text) values ('${id(who, 300 + n)}', '${id(who, n)}', 't')`);
  };
  for (const n of [1, 3, 5]) book(n);
  book(4, "processing");
  psqlAs(user, `insert into public.book_sections (id, book_id, title, sort_order) values ('${id(who, 101)}', '${id(who, 1)}', 'Chapter One', 1), ('${id(who, 102)}', '${id(who, 1)}', 'Chapter Two', 2), ('${id(who, 105)}', '${id(who, 5)}', 'Full Book', 0)`);
  for (const [k, b, section] of [[10, 1, 101], [11, 1, 101], [12, 1, 101], [20, 1, 102], [21, 1, 102], [22, 1, 102], [23, 1, 102], [24, 1, 102], [13, 3, 0], [14, 4, 0], [30, 5, 105]] as const) {
    psqlAs(user, `insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, provenance_quote) values ('${id(who, k)}', '${id(who, b)}', ${section ? `'${id(who, section)}'` : "null"}, '${id(who, 300 + b)}', 'Lesson ${k} ${who}mark', 'Claim ${k} ${who}mark', 'quote')`);
    psql(`update public.lessons set rank = ${k} where id = '${id(who, k)}'`);
  }
  psql(`update public.lessons set status = 'archived' where id = '${id(who, 12)}'`);
  psql(`update public.books set deleted_at = now() where id = '${id(who, 3)}'`);
}
const count = () => psql(`select count(*) from public.podcast_episodes where user_id in ('${A}','${B}')`);
const own = { title: "kept", lines: [{ speaker: "a" as const, text: "kept line" }] };
const chapter = (who: "a" | "b") => id(who, 102);
/** One press as the page makes it: it sends the ids of the lessons it lists. */
const press = async (db: SupabaseClient<Database>, user: string, book: string, topic: string) => make.makePart(db, user, book, topic, (await store.loadPodcast(db, user, book))?.topics.find((t) => t.key === topic)?.next.map((l) => l.id) ?? []);
const parts = async (db: SupabaseClient<Database>, user: string, book: string) => (await store.loadPodcast(db, user, book))!.topics.map((t) => [t.title, t.parts.map((p) => p.lessonIds), t.next.map((l) => l.id), t.partsLeft]);

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@podcast.test'), ('${B}', 'b@podcast.test')`);
  seed(A, "a");
  seed(B, "b");
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  connectorA = client({ sub: A, role: "authenticated", ulm_connector: "true" });
  anon = client({ role: "anon" });
  store = await import("@/lib/self-mastery/podcast/store");
  make = await import("@/lib/self-mastery/podcast/make");
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});
beforeEach(() => {
  sent.length = 0;
});

describe("a book's podcast, as two people", () => {
  it("the topics are the saved chapters; a book without any is one topic; archived lessons are not talked about", async () => {
    expect(await parts(dbA, A, id("a", 1))).toEqual([
      ["Chapter One", [], [id("a", 10), id("a", 11)], 1],
      ["Chapter Two", [], [20, 21, 22, 23].map((k) => id("a", k)), 2],
    ]);
    expect((await parts(dbA, A, id("a", 5))).map((t) => t[0])).toEqual(["The whole book"]);
  });

  it("the parts follow the book, not the order the lessons were picked in", async () => {
    const book = id("a", 6);
    psqlAs(A, `insert into public.books (id, title, status) values ('${book}', 'Order', 'ready')`);
    psqlAs(A, `insert into public.book_sections (id, book_id, title, sort_order) values ('${id("a", 106)}', '${book}', 'Late chapter', 2), ('${id("a", 107)}', '${book}', 'Early chapter', 1)`);
    // ranks run against the passages inside the early chapter; and the late chapter's one passage is set before them, so that only the chapters' own
    // places can put it last
    for (const [k, chapterNo, passage, rank] of [[60, 106, 0, 1], [61, 107, 1, 4], [62, 107, 2, 3], [63, 107, 3, 2]] as const) {
      psqlAs(A, `insert into public.source_chunks (id, book_id, text, sort_order) values ('${id("a", 360 + k)}', '${book}', 't', ${passage})`);
      psqlAs(A, `insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('${id("a", k)}', '${book}', '${id("a", chapterNo)}', '${id("a", 360 + k)}', 'L${k}', 'quote')`);
      psql(`update public.lessons set rank = ${rank}, status = 'active' where id = '${id("a", k)}'`);
    }
    expect((await parts(dbA, A, book)).map((t) => [t[0], t[2]])).toEqual([
      ["Early chapter", [id("a", 61), id("a", 62), id("a", 63)]],
      ["Late chapter", [id("a", 60)]],
    ]);
    psql(`delete from public.books where id = '${book}'`);
  });

  it("after the real selection step kept some of many ideas, rank runs against the book, and the podcast still follows the book", async () => {
    const book = id("a", 7);
    // 48 pages: the step keeps 6 of the 18 ideas. The strongest ones stand at the end of the book.
    psqlAs(A, `insert into public.books (id, title, status) values ('${book}', 'Long', 'processing')`);
    psql(`update public.books set page_count = 48 where id = '${book}'`);
    for (const n of [0, 1, 2]) psqlAs(A, `insert into public.book_sections (id, book_id, title, sort_order) values ('${id("a", 110 + n)}', '${book}', 'Part ${n + 1}', ${n})`);
    for (let i = 0; i < 18; i++) {
      const section = id("a", 110 + Math.floor(i / 6));
      const evidence = i >= 12 ? "strong_research" : i >= 6 ? "single_study" : "author_anecdote";
      psqlAs(A, `insert into public.source_chunks (id, book_id, section_id, text, page_start, sort_order) values ('${id("a", 500 + i)}', '${book}', '${section}', 't', ${i + 1}, ${i})`);
      psqlAs(A, `insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, mechanism, action_template, evidence_strength, page_ref, provenance_quote) values ('${id("a", 700 + i)}', '${book}', '${section}', '${id("a", 500 + i)}', 'Idea ${i}', 'Claim ${i}', 'm', 'a', '${evidence}', ${i + 1}, 'quote')`);
    }
    psql(`update public.lessons set status = 'archived', rank = null where book_id = '${book}'`);
    const { STAGE_HANDLERS } = await import("@/lib/self-mastery/ingestion/worker-stages");
    await STAGE_HANDLERS.merging!({ job: { id: id("a", 900), book_id: book, user_id: A, cursor_chunk_index: 0 } as never, supabase: client({ role: "service_role" }) as never });
    const byRank = psql(`select string_agg(page_ref::text, ',' order by rank) from public.lessons where book_id = '${book}' and rank is not null`).split(",").map(Number);
    console.log("pages of the kept ideas in rank order:", byRank.join(","));
    expect(byRank).toHaveLength(6);
    expect(byRank).not.toEqual([...byRank].sort((x, y) => x - y));
    psql(`update public.lessons set status = 'active' where book_id = '${book}' and rank is not null; update public.books set status = 'ready' where id = '${book}'`);
    const podcast = (await store.loadPodcast(dbA, A, book))!;
    const inBook = [...byRank].sort((x, y) => x - y).map((page) => id("a", 700 + page - 1));
    expect(podcast.topics.flatMap((t) => t.lessons.map((l) => l.id))).toEqual(inBook);
    expect(podcast.topics.map((t) => t.title)).toEqual(["Part 1", "Part 2", "Part 3"]);
    psql(`delete from public.books where id = '${book}'`);
  });

  it("each press makes the next part from that person's own lessons only, until the chapter is covered", async () => {
    expect(await press(dbA, A, id("a", 1), chapter("a"))).toEqual({ status: "made" });
    expect(sent[0]).toContain("Claim 20 amark");
    expect(sent[0]).toContain("Claim 23 amark");
    expect(sent[0]).not.toContain("Claim 24 amark");
    expect(sent[0]).not.toContain("Claim 10 amark");
    expect(sent[0]).not.toContain("bmark");
    expect(await press(dbA, A, id("a", 1), chapter("a"))).toEqual({ status: "made" });
    expect(sent[1]).toContain("Claim 24 amark");
    expect(await press(dbA, A, id("a", 1), chapter("a"))).toEqual({ status: "blocked", blocker: "nothing_left" });
    expect(await press(dbB, B, id("b", 5), "book")).toEqual({ status: "made" });
    expect(sent).toHaveLength(3);
    expect((await parts(dbA, A, id("a", 1)))[1]).toEqual(["Chapter Two", [[20, 21, 22, 23].map((k) => id("a", k)), [id("a", 24)]], [], 0]);
    expect(count()).toBe("3");
  });

  it("a page opened before another tab made a part sends nothing: not other lessons than it lists", async () => {
    const listed = (await store.loadPodcast(dbB, B, id("b", 1)))!.topics.find((t) => t.key === chapter("b"))!.next.map((l) => l.id);
    expect(await press(dbB, B, id("b", 1), chapter("b"))).toEqual({ status: "made" });
    const requests = sent.length;
    expect(await make.makePart(dbB, B, id("b", 1), chapter("b"), listed)).toEqual({ status: "blocked", blocker: "changed" });
    expect(sent).toHaveLength(requests);
    await store.removePart(dbB, B, listed[0]!);
  });

  it("another person's book, a binned one, an unfinished one: nothing is read as theirs and nothing is sent", async () => {
    for (const book of [id("b", 1), id("a", 3), id("a", 4)]) {
      expect(await store.loadPodcast(dbA, A, book)).toBeNull();
      expect(await press(dbA, A, book, "book")).toEqual({ status: "blocked", blocker: "no_topic" });
    }
    expect(sent).toEqual([]);
  });

  it("nobody reads, changes or removes another person's rows, even asking for their id", async () => {
    expect((await dbB.from("podcast_episodes").select("*")).data?.map((r) => r.user_id)).toEqual([B]);
    expect(await store.loadPodcast(dbB, A, id("a", 1))).toBeNull();
    expect((await dbB.from("podcast_episodes").update({ title: "taken" }).eq("user_id", A).select()).data).toEqual([]);
    await store.removePart(dbB, A, id("a", 20));
    await expect(store.savePart(dbB, A, [id("a", 10)], own)).rejects.toMatchObject({ code: "42501" });
    expect((await dbB.from("podcast_episodes").update({ user_id: A }).eq("user_id", B)).error?.code).toBe("42501");
    expect(psql(`select count(*) from public.podcast_episodes where user_id = '${A}' and title like 'talk%'`)).toBe("2");
  });

  it("a part cannot hang on another person's lesson, not even with the server key", async () => {
    await expect(store.savePart(dbB, B, [id("a", 10)], own)).rejects.toMatchObject({ code: "23503" });
    expect(() => psql(`insert into public.podcast_episodes (user_id, lesson_id, lesson_ids, title, script) values ('${B}', '${id("a", 10)}', array['${id("a", 10)}']::uuid[], 't', 'A: s')`)).toThrow(/podcast_episodes_lesson_fkey/);
  });

  it("a connector session of the same person sees nothing and changes nothing", async () => {
    const before = count();
    expect((await connectorA.from("podcast_episodes").select("*")).data).toEqual([]);
    expect(await press(connectorA, A, id("a", 1), id("a", 101))).toMatchObject({ status: "failed", message: "Your AI answered, but the part couldn't be saved. Try again." });
    await expect(store.savePart(connectorA, A, [id("a", 20)], own)).rejects.toMatchObject({ code: "42501" });
    // a plain insert too, on a lesson with no part
    expect((await connectorA.from("podcast_episodes").insert({ user_id: A, lesson_id: id("a", 10), lesson_ids: [id("a", 10)], title: "t", script: "A: by an app" })).error?.code).toBe("42501");
    expect((await connectorA.from("podcast_episodes").update({ title: "by an app" }).eq("user_id", A).select()).data).toEqual([]);
    await store.removePart(connectorA, A, id("a", 20));
    expect(count()).toBe(before);
    expect(psql(`select count(*) from public.podcast_episodes where title = 'by an app' or script like '%by an app%'`)).toBe("0");
  });

  it("a signed-out visitor has no rights at all", async () => {
    expect((await anon.from("podcast_episodes").select("*")).error?.code).toBe("42501");
    expect((await anon.from("podcast_episodes").delete().eq("user_id", A)).error?.code).toBe("42501");
    expect((await anon.from("podcast_episodes").insert({ user_id: A, lesson_id: id("a", 10), lesson_ids: [id("a", 10)], title: "t", script: "A: s" })).error?.code).toBe("42501");
    expect(psql(`select count(*) from information_schema.role_table_grants where grantee = 'anon' and table_name = 'podcast_episodes'`)).toBe("0");
  });

  it("the limits hold in the database too", async () => {
    const one = id("a", 10);
    const put = async (over: Record<string, unknown>) => (await dbA.from("podcast_episodes").insert({ user_id: A, lesson_id: one, lesson_ids: [one], title: "t", script: "A: s", ...over })).error?.code;
    for (const bad of [{ title: " " }, { title: "t".repeat(201) }, { script: " " }, { script: "s".repeat(8001) }, { lesson_ids: [] }, { lesson_ids: [id("a", 11)] }, { lesson_ids: [one, id("a", 11), id("a", 20), id("a", 21), id("a", 22)] }, { lesson_ids: [one, null] }, { lesson_ids: [[one]] }]) {
      expect(await put(bad), JSON.stringify(bad).slice(0, 80)).toBe("23514");
    }
    expect(await put({ title: "t".repeat(200), script: "s".repeat(8000), lesson_ids: [one, id("a", 11), id("a", 20), id("a", 21)] })).toBeUndefined();
    await store.removePart(dbA, A, one);
  });

  it("an answer carrying half an emoji, a NUL and far too much text is really saved: the paid answer is not lost", async () => {
    await expect(store.savePart(dbA, A, [id("a", 10)], { title: "t", lines: [{ speaker: "a", text: "half \ud83d" }] })).rejects.toBeTruthy(); // why: the database refuses half a character
    // each line is cut at 600 units, and the cut falls inside the emoji; many words, so that what is left is still a conversation
    next = talk(`${"t".repeat(149)}😀`, `half \ud83d and a NUL\u0000 ${"word ".repeat(116)}ab😀 tail`);
    next.lines = [...next.lines, ...next.lines, ...next.lines];
    expect(await press(dbA, A, id("a", 1), id("a", 101))).toEqual({ status: "made" });
    next = null;
    const kept = (await store.loadPodcast(dbA, A, id("a", 1)))!.topics[0]!.parts[0]!;
    expect(kept.title).toBe("t".repeat(149));
    expect(kept.lines.length).toBeGreaterThanOrEqual(6);
    expect(kept.lines.every((l) => l.text.isWellFormed() && !l.text.includes("\u0000"))).toBe(true);
    expect(kept.lines[0]!.text).toBe(`half \ufffd and a NUL ${"word ".repeat(116)}ab`);
  });

  it("applying the file again keeps the rows and the rules", async () => {
    const rules = () => psql(`select string_agg(policyname || ':' || permissive || ':' || cmd, ',' order by policyname) from pg_policies where tablename = 'podcast_episodes'`);
    const before = [count(), rules()];
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(FILE), stdio: ["pipe", "pipe", "pipe"] });
    expect([count(), rules()]).toEqual(before);
    expect(before[1]).toBe("podcast_episodes_no_connector:RESTRICTIVE:ALL,podcast_episodes_own_row:PERMISSIVE:ALL");
  });

  it("a part goes with its first lesson and with its book; all go with the account", async () => {
    // A: lessons 10, 20 and 24; B: lesson 30
    expect(count()).toBe("4");
    psql(`delete from public.lessons where id = '${id("a", 20)}'`);
    expect(count()).toBe("3");
    psql(`delete from public.books where id = '${id("a", 1)}'`);
    expect(count()).toBe("1");
    await store.savePart(dbA, A, [id("a", 30)], own);
    psql(`select public.purge_user_data('${A}'::uuid)`);
    expect(count()).toBe("1");
    expect(psql(`select count(*) from public.podcast_episodes where user_id = '${B}'`)).toBe("1");
  });
});
