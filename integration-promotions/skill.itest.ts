/**
 * The skill tree's steps (card F6) from a local throwaway database, as TWO different people and a signed-out visitor (scripts/test-promotions.sh).
 * REAL: the tables with their rules and triggers (an "I do this now" check-in pauses the cards, as in the app), PostgREST, and the app's own reading and step code
 * called with each person's own database client. No AI.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-6666-0000-0000-00000000000a";
const B = "bbbbbbbb-6666-0000-0000-00000000000b";
const id = (who: "a" | "b", k: number) => `${k.toString(16).padStart(8, "0")}-6666-4000-8000-0000000000${who}1`;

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
let load: typeof import("@/lib/self-mastery/skill/load");
let concepts: typeof import("@/lib/self-mastery/concepts/fetch-concepts");

/**
 * Lessons 10 recalled, 11 recalled long ago (faded), 12 answered badly (seen), 13 questions never answered, 14 "I do this now", 15 no action to try,
 * 16 "still testing".
 */
const LESSONS = [10, 11, 12, 13, 14, 15, 16];
function seed(user: string, who: "a" | "b") {
  const book = id(who, 1);
  psqlAs(user, `insert into public.books (id, title, status) values ('${book}', 'Book ${who}', 'ready'); insert into public.book_sections (id, book_id, title) values ('${id(who, 2)}', '${book}', 'S'); insert into public.source_chunks (id, book_id, section_id, text) values ('${id(who, 3)}', '${book}', '${id(who, 2)}', 't')`);
  for (const k of LESSONS) {
    const lesson = id(who, k);
    psqlAs(user, `insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, action_template, provenance_quote) values ('${lesson}', '${book}', '${id(who, 2)}', '${id(who, 3)}', 'qq${k}x ${who}', 'ww${k}x ee${k}x', ${k === 15 ? "null" : "'try it'"}, 'quote')`);
    psql(`update public.lessons set rank = ${k} where id = '${lesson}'`);
    psqlAs(user, `insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${id(who, 100 + k)}', '${lesson}', '${book}', 'free_recall', 'p', 'a'), ('${id(who, 200 + k)}', '${lesson}', '${book}', 'why', 'p', 'a')`);
  }
  const answered = (k: number, card: number, state: string, rating: number, days: number, stability = 30) =>
    psqlAs(user, `insert into public.card_states (card_id, state, stability, difficulty, due_at, reps, lapses, last_review_at, last_rating) values ('${id(who, card + k)}', '${state}', ${stability}, 5, now() + interval '5 days', 2, 0, now() - interval '${days} days', ${rating})`);
  const review = (k: number, card: number, before: string, after: string, rating: number, days: number) =>
    psqlAs(user, `insert into public.reviews (card_id, book_id, rating, request_retention, state_before, state_after, learning_steps_after, reviewed_at) values ('${id(who, card + k)}', '${book}', ${rating}, 0.9, '${before}', '${after}', 0, now() - interval '${days} days')`);
  for (const k of [10, 11, 15, 16]) {
    const days = k === 11 ? 400 : 2;
    answered(k, 100, "review", 3, days, k === 11 ? 1 : 30);
    answered(k, 200, "review", 3, days);
    review(k, 100, "new", "review", 3, days + 4);
    review(k, 100, "review", "review", 3, days);
  }
  answered(12, 100, "learning", 1, 1);
  for (const [k, verdict] of [[14, "adopted"], [16, "still_testing"]] as const) {
    psqlAs(user, `insert into public.lesson_promotions (id, lesson_id, accepted_text) values ('${id(who, 300 + k)}', '${id(who, k)}', 'do it'); insert into public.lesson_verdicts (promotion_id, verdict) values ('${id(who, 300 + k)}', '${verdict}')`);
  }
}
const ids = (who: "a" | "b") => LESSONS.map((k) => id(who, k));
const steps = (m: Map<string, { step: number }>, who: "a" | "b") => ids(who).map((i) => m.get(i)?.step);

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@skill.test'), ('${B}', 'b@skill.test')`);
  seed(A, "a");
  seed(B, "b");
  // B has also done what A has not
  psqlAs(B, `insert into public.lesson_promotions (id, lesson_id, accepted_text) values ('${id("b", 400)}', '${id("b", 13)}', 'do it'); insert into public.lesson_verdicts (promotion_id, verdict) values ('${id("b", 400)}', 'adopted')`);
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  load = await import("@/lib/self-mastery/skill/load");
  concepts = await import("@/lib/self-mastery/concepts/fetch-concepts");
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("the skill tree's steps from saved answers and check-ins, as two people", () => {
  it("each lesson stands where its own saved facts put it", async () => {
    const out = await load.loadProgress(dbA, A, ids("a"), new Date());
    expect(steps(out, "a")).toEqual([3, 2, 1, 0, 4, 3, 3]);
    expect(out.get(id("a", 11))!.note).toBe("faded");
    expect(out.get(id("a", 15))!.canTry).toBe(false);
    expect(out.get(id("a", 10))!.canTry).toBe(true);
    // the check-in did what it does in the app: the cards are paused; the step stays
    expect(psql(`select count(*) from public.cards where lesson_id = '${id("a", 14)}' and suspended_at is not null`)).toBe("2");
  });

  it("through the concept map's own lessons", async () => {
    const map = await concepts.fetchConceptMap(dbA, A);
    const lessonIds = map.concepts.flatMap((c) => c.sources.map((s) => s.lessonId));
    expect([...lessonIds].sort()).toEqual([...ids("a")].sort());
    expect((await load.loadProgress(dbA, A, lessonIds, new Date())).size).toBe(LESSONS.length);
  });

  it("another person's answers and check-ins are never read, even asking for their lessons and their id", async () => {
    expect(steps(await load.loadProgress(dbB, A, ids("a"), new Date()), "a")).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(steps(await load.loadProgress(dbA, A, ids("b"), new Date()), "b")).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(steps(await load.loadProgress(dbB, B, ids("b"), new Date()), "b")).toEqual([3, 2, 1, 4, 4, 3, 3]);
  });

  it("a miss takes recall away at once", async () => {
    psqlAs(A, `insert into public.reviews (card_id, book_id, rating, request_retention, state_before, state_after, learning_steps_after) values ('${id("a", 110)}', '${id("a", 1)}', 1, 0.9, 'review', 'relearning', 0)`);
    psqlAs(A, `update public.card_states set state = 'relearning', last_rating = 1, last_review_at = now() where card_id = '${id("a", 110)}'`);
    const out = await load.loadProgress(dbA, A, [id("a", 10)], new Date());
    expect(out.get(id("a", 10))).toMatchObject({ step: 2, note: "missed" });
  });

  it("a signed-out visitor's read fails; it is never an empty answer", async () => {
    await expect(load.loadProgress(client({ role: "anon" }), A, ids("a"), new Date())).rejects.toMatchObject({ code: "42501" });
  });
});
