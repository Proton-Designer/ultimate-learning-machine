/**
 * The Feed (card F1) on a local throwaway database, as TWO different people (scripts/test-promotions.sh).
 *
 * REAL: the database (row security, the queue function, the review function), PostgREST, and the app's own feed code (lib/self-mastery/feed/build-feed.ts) and
 * review code (submitCardReview, the function the feed's answer goes through) called with each person's own database client. Nothing is faked.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-5555-0000-0000-00000000000a";
const B = "bbbbbbbb-5555-0000-0000-00000000000b";
const id = (who: "a" | "b", k: number) => `${k.toString(16).padStart(8, "0")}-5555-4000-8000-0000000000${who}1`;

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
}
/** SQL run as one person (row security applies, their id is the caller), like the app's own client would. */
function psqlAs(user: string, sql: string): string {
  return psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
}
const asPerson = (user: string) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, { sub: user, role: "authenticated" })}` } }) as unknown as SupabaseClient<Database>;

let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let feed: typeof import("@/lib/self-mastery/feed/build-feed");
let session: typeof import("@/lib/self-mastery/session/build-session");

/** One person's books: a ready one (lessons with and without a rank, cards in several states), a hidden one, one still processing. */
function seed(user: string, who: "a" | "b") {
  const book = id(who, 1), hidden = id(who, 2), processing = id(who, 3);
  const sec = id(who, 4), chunk = id(who, 5);
  psqlAs(user, `
insert into public.books (id, title, status) values ('${book}', 'Ready ${who}', 'ready'), ('${hidden}', 'Hidden ${who}', 'ready'), ('${processing}', 'Processing ${who}', 'processing');
insert into public.book_sections (id, book_id, title) values ('${sec}', '${book}', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${sec}', 'text');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote, mechanism, action_template) values
  ('${id(who, 10)}', '${book}', '${sec}', '${chunk}', 'Visible lesson ${who}', 'q', 'Why ${who}', 'Do ${who}'),
  ('${id(who, 11)}', '${book}', '${sec}', '${chunk}', 'Unselected lesson ${who}', 'q', 'm', 'a'),
  ('${id(who, 12)}', '${book}', '${sec}', '${chunk}', 'Cardless lesson ${who}', 'q', 'm', 'a');
insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values
  ('${id(who, 20)}', '${id(who, 10)}', '${book}', 'free_recall', 'Due question ${who}?', 'SECRET ANSWER ${who}'),
  ('${id(who, 21)}', '${id(who, 10)}', '${book}', 'free_recall', 'Future question ${who}?', 'a'),
  ('${id(who, 22)}', '${id(who, 10)}', '${book}', 'free_recall', 'New question ${who}?', 'a'),
  ('${id(who, 23)}', '${id(who, 10)}', '${book}', 'free_recall', 'Paused question ${who}?', 'a');
insert into public.card_states (card_id) values ('${id(who, 20)}'), ('${id(who, 21)}'), ('${id(who, 22)}'), ('${id(who, 23)}')`);
  // the hidden book's lesson and its due card (the book is hidden afterwards: deleting a book with history only hides it)
  psql(`select set_config('request.jwt.claim.sub', '${user}', true); insert into public.book_sections (id, book_id, title) values ('${id(who, 30)}', '${hidden}', 'S');
        insert into public.source_chunks (id, book_id, section_id, text) values ('${id(who, 31)}', '${hidden}', '${id(who, 30)}', 't');
        insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote, mechanism, action_template) values ('${id(who, 32)}', '${hidden}', '${id(who, 30)}', '${id(who, 31)}', 'Hidden lesson ${who}', 'q', 'm', 'a');
        insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${id(who, 33)}', '${id(who, 32)}', '${hidden}', 'free_recall', 'Hidden question ${who}?', 'a');
        insert into public.card_states (card_id) values ('${id(who, 33)}');
        insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote, mechanism, action_template) values ('${id(who, 34)}', '${processing}', '${sec}', '${chunk}', 'Processing lesson ${who}', 'q', 'm', 'a')`.replace(/\$\{who\}/g, who));
  // lessons are selected when they have a rank; states: due now, due later, never reviewed (new), paused, hidden book
  psql(`update public.lessons set rank = 1 where id in ('${id(who, 10)}', '${id(who, 32)}', '${id(who, 34)}')`);
  psql(`update public.lessons set rank = 2, status = 'archived' where id = '${id(who, 12)}'`); // selected, but it ended with no card: never shown
  psql(`update public.card_states set state = 'review', stability = 3, difficulty = 5, reps = 2, last_review_at = now() - interval '3 days', due_at = now() - interval '1 day' where card_id in ('${id(who, 20)}', '${id(who, 23)}', '${id(who, 33)}')`);
  psql(`update public.card_states set state = 'review', stability = 3, difficulty = 5, reps = 2, last_review_at = now() - interval '1 day', due_at = now() + interval '5 days' where card_id = '${id(who, 21)}'`);
  psql(`update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id = '${id(who, 23)}'`);
  psql(`update public.books set deleted_at = now() where id = '${hidden}'`);
}

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-promotions.sh").not.toBe("");
  feed = await import("@/lib/self-mastery/feed/build-feed");
  session = await import("@/lib/self-mastery/session/build-session");
  psql(`insert into auth.users (id, aud, role, email) values ('${A}', 'authenticated', 'authenticated', 'fa@test.invalid'), ('${B}', 'authenticated', 'authenticated', 'fb@test.invalid')`);
  seed(A, "a");
  seed(B, "b");
  dbA = asPerson(A);
  dbB = asPerson(B);
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

const titles = (items: Awaited<ReturnType<typeof feed.buildFeed>>) => items.filter((i) => i.kind === "lesson").map((i) => (i as { title: string }).title);
const prompts = (items: Awaited<ReturnType<typeof feed.buildFeed>>) => items.filter((i) => i.kind === "quiz").map((i) => (i as { prompt: string }).prompt);

describe("the feed of one person, as two people", () => {
  it("A sees only A's selected, active lessons of ready, visible books (not the unselected, cardless, hidden, still-processing or B's)", async () => {
    const items = await feed.buildFeed(dbA as never, A);
    expect(titles(items)).toEqual(["Visible lesson a"]);
    const lesson = items.find((i) => i.kind === "lesson") as { why: string | null; action: string | null; bookTitle: string };
    expect(lesson).toMatchObject({ why: "Why a", action: "Do a", bookTitle: "Ready a" });
  });
  it("A's questions: only the card due now in the visible book; not the future, new, paused or hidden-book ones, and not B's", async () => {
    const items = await feed.buildFeed(dbA as never, A);
    expect(prompts(items)).toEqual(["Due question a?"]);
    expect(JSON.stringify(items)).not.toMatch(/SECRET ANSWER/); // the answer is never part of the feed
    expect(JSON.stringify(items)).not.toMatch(/ b|\bb\b|Hidden|Paused|Future|New question/);
  });
  it("B sees only B's, the same way (and none of A's)", async () => {
    const items = await feed.buildFeed(dbB as never, B);
    expect(titles(items)).toEqual(["Visible lesson b"]);
    expect(prompts(items)).toEqual(["Due question b?"]);
  });
  it("asking for B's id with A's client still gives A's own rows only (the database's row rules, not the id, decide)", async () => {
    const items = await feed.buildFeed(dbA as never, B);
    expect(titles(items)).toEqual([]);
    expect(JSON.stringify(items)).not.toMatch(/ b\b/);
  });
  it("a lesson pulled in by its book being hidden later leaves the feed; a paused card that is un-paused returns", async () => {
    psql(`update public.cards set suspended_at = null, suspended_reason = null where id = '${id("a", 23)}'`);
    expect(prompts(await feed.buildFeed(dbA as never, A)).sort()).toEqual(["Due question a?", "Paused question a?"]);
    psql(`update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id = '${id("a", 23)}'`);
    expect(prompts(await feed.buildFeed(dbA as never, A))).toEqual(["Due question a?"]);
  });
});

describe("answering a feed question goes through the normal review path", () => {
  it("one review is recorded for the person, the card leaves the due list, and swiping alone had recorded nothing", async () => {
    const reviewsBefore = Number(psql(`select count(*) from public.reviews where user_id = '${A}'`));
    expect(reviewsBefore).toBe(0); // building the feed above recorded nothing
    const today = new Date().toISOString().slice(0, 10);
    const s = await session.startTodaysSession(dbA as never, today);
    const current = await session.fetchCardState(dbA as never, A, id("a", 20));
    const { desiredRetention } = await session.loadSessionSettings(dbA as never, A);
    const out = await session.submitCardReview(dbA as never, { desiredRetention, userId: A, currentState: current, cardId: id("a", 20), sessionId: s.id, rating: 3, elapsedMs: 4000, answeredText: "", aiFeedback: null, aiSuggestedRating: null, confidence: null, now: new Date() });
    expect(out.scheduledDays).toBeGreaterThan(0);
    expect(Number(psql(`select count(*) from public.reviews where user_id = '${A}' and card_id = '${id("a", 20)}' and session_id = '${s.id}' and rating = 3`))).toBe(1);
    expect(prompts(await feed.buildFeed(dbA as never, A))).toEqual([]); // no longer due
    // the same session is reused by the next call (today's session is resumed, not duplicated)
    const again = await session.startTodaysSession(dbA as never, today);
    expect(again.id).toBe(s.id);
  });
  it("B cannot review A's card, with A's session or B's own", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const sB = await session.startTodaysSession(dbB as never, today);
    const current = await session.fetchCardState(dbA as never, A, id("a", 21));
    const { desiredRetention } = await session.loadSessionSettings(dbB as never, B);
    await expect(
      session.submitCardReview(dbB as never, { desiredRetention, userId: B, currentState: current, cardId: id("a", 21), sessionId: sB.id, rating: 3, elapsedMs: 1000, answeredText: "", aiFeedback: null, aiSuggestedRating: null, confidence: null, now: new Date() }),
    ).rejects.toBeTruthy();
    expect(Number(psql(`select count(*) from public.reviews where card_id = '${id("a", 21)}'`))).toBe(0);
  });
});

describe("which ideas come first, on the real tables", () => {
  it("an idea with no answered card comes before the one whose cards were answered; nothing of the other person's", async () => {
    psql(`select set_config('request.jwt.claim.sub', '${A}', true); insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote, mechanism, action_template, rank)
      values ('${id("a", 40)}', '${id("a", 1)}', '${id("a", 4)}', '${id("a", 5)}', 'Never answered a', 'q', '${"Spacing works because each return asks the memory to work again. ".repeat(30)}', 'Come back tomorrow.', 3)`);
    const items = await feed.buildFeed(dbA as never, A);
    expect(titles(items)).toEqual(["Never answered a", "Visible lesson a"]);
    const long = items.find((i) => i.kind === "lesson") as { shortened?: boolean; why: string; action: string; bookId: string };
    expect(long).toMatchObject({ shortened: true, action: "Come back tomorrow.", bookId: id("a", 1) });
    expect(long.why.endsWith("again.")).toBe(true);
    expect(titles(await feed.buildFeed(dbB as never, B))).toEqual(["Visible lesson b"]);
  });
});

describe("ideas moved on from, on the real tables", () => {
  it("an idea moved on from goes behind one not seen; the other person can't mark it", async () => {
    const seen = await import("@/lib/self-mastery/feed/seen-store");
    psql(`select set_config('request.jwt.claim.sub', '${A}', true); insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote, rank) values ('${id("a", 41)}', '${id("a", 1)}', '${id("a", 4)}', '${id("a", 5)}', 'Also never a', 'q', 4)`);
    expect(titles(await feed.buildFeed(dbA as never, A))).toEqual(["Never answered a", "Also never a", "Visible lesson a"]);
    expect(await seen.saveSeen(dbB as never, { lessons: [id("a", 40)] })).toEqual({ ok: true }); // passed over: not B's
    expect(psql(`select count(*) from public.feed_seen`)).toBe("0");
    expect(await seen.saveSeen(dbA as never, { lessons: [id("a", 40)] })).toEqual({ ok: true });
    expect(titles(await feed.buildFeed(dbA as never, A))).toEqual(["Also never a", "Visible lesson a", "Never answered a"]); // answered long ago comes before the one just moved on from
    expect((await seen.loadSeen(dbB as never, A)).seen.size).toBe(0);
  });
});
