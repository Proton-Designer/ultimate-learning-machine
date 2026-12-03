// @vitest-environment jsdom
/**
 * Weak spots and "drill these" (card F10) on a local throwaway database, as TWO different people (scripts/test-promotions.sh).
 *
 * REAL: the database (row rules, submit_review), PostgREST, the app's reading of weak spots, the drill session, the offline queue and the REVIEW SCREEN,
 * clicked in a made-up page. FAKE: only the Next.js server-action wire (the screen's calls go straight to the same functions) and AI feedback (none).
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { execFileSync } from "node:child_process";
import { createElement } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
/** Two people, new ones for every case: saved answers can never be deleted, so no case sees another one's. */
let A = "";
let B = "";
let people = 0;
const everyone: string[] = [];
function person(): string {
  const id = `${(++people).toString(16).padStart(8, "0")}-aaaa-4000-9000-00000000000a`;
  psql(`insert into auth.users (id, email) values ('${id}', 'p${people}@weak.test'); insert into public.profiles (user_id) values ('${id}') on conflict do nothing`);
  everyone.push(id);
  return id;
}
const TZ = "UTC";

type Db = SupabaseClient<Database>;
const client = (user: string) => new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, { sub: user, role: "authenticated" })}` } }) as unknown as Db;

let store: typeof import("@/lib/self-mastery/weak-spots/store");
let drill: typeof import("@/lib/self-mastery/weak-spots/drill");
let session: typeof import("@/lib/self-mastery/session/build-session");
let Overlay: typeof import("@/components/self-mastery/session/retrieval-session-overlay").RetrievalSessionOverlay;
let ELSEWHERE = "";

const today = () => new Date().toISOString().slice(0, 10);
const buildDrill = (user: string) => drill.buildDrillSession(client(user), { userId: user, localDate: today(), timezone: TZ });

vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({
  loadDrillSession: () => buildDrill(A),
  loadTodaysSession: () => Promise.reject(new Error("a drill never loads today's queue")),
  revealCardAnswer: (id: string) => session.fetchCardAnswer(client(A), id),
  revealLessonContext: (id: string) => session.fetchLessonContext(client(A), id),
  fetchCurrentCardState: (id: string) => session.fetchCardState(client(A), A, id),
  finishSession: () => new Promise(() => {}),
  logSelfExplanation: async () => {},
  revalidateAfterReview: async () => {},
}));
vi.mock("@/app/(app)/personal/answer-feedback-actions", () => ({ getAnswerFeedback: async () => null, getCardFeedbackState: async () => ({ notes: [], pending: false }), markCardFeedbackSeen: async () => {} }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => client(A) }));

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function psqlAs(user: string, sql: string): string {
  return psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
}

let n = 0;
const uuid = () => `${(++n).toString(16).padStart(8, "0")}-aaaa-4000-8000-000000000001`;
function book(user: string, title = "Book", status = "ready"): string {
  const id = uuid();
  psqlAs(user, `insert into public.books (id, title, status) values ('${id}', '${title}', '${status}')`);
  return id;
}
interface Idea {
  lesson: string;
  card: string;
  title: string;
}
/** An idea with one card that has been answered before and is not due for nine days. */
function idea(user: string, bookId: string): Idea {
  const section = uuid();
  const chunk = uuid();
  const lesson = uuid();
  const title = `Idea ${n}`;
  psqlAs(user, `insert into public.book_sections (id, book_id, title) values ('${section}', '${bookId}', 'S');
    insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${bookId}', '${section}', 't');
    insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, provenance_quote) values ('${lesson}', '${bookId}', '${section}', '${chunk}', '${title}', 'c', 'q')`);
  psql(`update public.lessons set status = 'active' where id = '${lesson}'`);
  return { lesson, title, card: addCard(user, bookId, lesson) };
}
function addCard(user: string, bookId: string, lesson: string, kind = "free_recall"): string {
  const card = uuid();
  psqlAs(user, `insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${card}', '${lesson}', '${bookId}', '${kind}', 'Question ${n}?', 'Answer.');
    insert into public.card_states (card_id, user_id, book_id, state) values ('${card}', '${user}', '${bookId}', 'new')`);
  psql(`update public.card_states set state = 'review', stability = 5, difficulty = 5, reps = 2, learning_steps = 0, last_rating = 1, last_review_at = now() - interval '3 days', due_at = now() + interval '9 days' where card_id = '${card}'`);
  return card;
}
/** A saved answer of some days ago. */
function answered(user: string, card: string, rating: number, daysAgo: number, confidence: string | null = null) {
  psql(`begin; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true);
    insert into public.reviews (card_id, user_id, book_id, rating, confidence, reviewed_at, request_retention, state_after, learning_steps_after)
    select '${card}', '${user}', book_id, ${rating}, ${confidence ? `'${confidence}'` : "null"}, now() - interval '${daysAgo} days', 0.9, 'review', 0 from public.cards where id = '${card}';
    commit;`);
}
const missedTwice = (user: string, i: Idea, daysAgo = 3) => {
  answered(user, i.card, 1, daysAgo + 1);
  answered(user, i.card, 1, daysAgo);
};
const reviews = (card: string) => Number(psql(`select count(*) from public.reviews where card_id = '${card}'`));
const listed = async (user: string) => (await store.loadWeakSpots(client(user), user, TZ)).map((s) => s.title);

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  store = await import("@/lib/self-mastery/weak-spots/store");
  drill = await import("@/lib/self-mastery/weak-spots/drill");
  session = await import("@/lib/self-mastery/session/build-session");
  const overlay = await import("@/components/self-mastery/session/retrieval-session-overlay");
  Overlay = overlay.RetrievalSessionOverlay;
  ELSEWHERE = overlay.ANSWERED_ELSEWHERE;
});
afterAll(() => {
  if (CONTAINER) for (const u of everyone) psql(`select public.purge_user_data('${u}'::uuid)`);
});
beforeEach(() => {
  A = person();
  B = person();
  window.localStorage.clear();
});
afterEach(() => cleanup());

describe("the list, from the saved answers", () => {
  it("missed twice, or once after Sure; gone after a good answer on a later day; the same day it waits", async () => {
    const b = book(A);
    const [twice, once, sure, healed, sameDay, hard] = [1, 2, 3, 4, 5, 6].map(() => idea(A, b));
    missedTwice(A, twice!);
    answered(A, once!.card, 1, 3);
    answered(A, sure!.card, 1, 3, "sure");
    missedTwice(A, healed!);
    answered(A, healed!.card, 3, 1);
    answered(A, sameDay!.card, 1, 0);
    answered(A, sameDay!.card, 1, 0);
    answered(A, sameDay!.card, 3, 0);
    missedTwice(A, hard!, 5); // missed longer ago than the first one, so listed after it
    answered(A, hard!.card, 2, 1);
    const spots = await store.loadWeakSpots(client(A), A, TZ);
    expect(spots.map((s) => [s.title, s.misses, s.sureMiss, s.wellSinceMiss])).toEqual([
      [twice!.title, 2, false, false],
      [hard!.title, 2, false, false],
      [sure!.title, 1, true, false],
      [sameDay!.title, 2, false, true],
    ]);
  });

  it("only active ideas of ready books out of the bin, and no paused card's answers", async () => {
    const b = book(A);
    const binned = book(A, "binned");
    const busy = book(A, "busy");
    const [good, archived, paused] = [idea(A, b), idea(A, b), idea(A, b)];
    const [inBin, inBusy] = [idea(A, binned), idea(A, busy)];
    for (const i of [good, archived, paused, inBin, inBusy]) missedTwice(A, i);
    psql(`update public.lessons set status = 'archived' where id = '${archived.lesson}';
      update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id = '${paused.card}';
      update public.books set deleted_at = now() where id = '${binned}';
      update public.books set status = 'processing' where id = '${busy}'`);
    // a paused card beside a live one: its miss does not count with the live card's, and its good answer takes nothing off
    const [oneEach, kept] = [idea(A, b), idea(A, b)];
    const offA = addCard(A, b, oneEach.lesson, "why");
    answered(A, oneEach.card, 1, 3);
    answered(A, offA, 1, 2);
    const offB = addCard(A, b, kept.lesson, "why");
    missedTwice(A, kept, 5);
    answered(A, offB, 3, 1);
    psql(`update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id in ('${offA}', '${offB}')`);
    expect(await listed(A)).toEqual([good.title, kept.title]);
  });

  it("each person only ever gets their own, also when asking for the other's id", async () => {
    const mine = idea(A, book(A));
    const theirs = idea(B, book(B));
    missedTwice(A, mine);
    missedTwice(B, theirs);
    expect(await listed(A)).toEqual([mine.title]);
    expect(await listed(B)).toEqual([theirs.title]);
    expect(await store.loadWeakSpots(client(B), A, TZ)).toEqual([]);
  });
});

describe("a drill", () => {
  it("asks one card per idea, the newest miss, ten at most, in today's session, with how often each was answered", async () => {
    const b = book(A);
    const ideas = Array.from({ length: 12 }, () => idea(A, b));
    ideas.forEach((i, k) => missedTwice(A, i, 3 + k));
    const other = addCard(A, b, ideas[0]!.lesson, "why");
    answered(A, other, 1, 2); // the newest miss of idea 1 is on its other card
    const built = await buildDrill(A);
    expect(built.plan.due).toHaveLength(10);
    expect([built.plan.warmUp, built.plan.fresh, built.plan.closer]).toEqual([[], [], null]);
    expect(built.plan.due[0]).toMatchObject({ id: other, lessonId: ideas[0]!.lesson, repsAtLoad: 2, reason: "due" });
    expect(built.plan.due.map((c) => c.lessonId)).toEqual(ideas.slice(0, 10).map((i) => i.lesson));
    expect(JSON.stringify(built)).not.toContain("Answer.");
    expect(psql(`select count(*) || '|' || max(array_to_string(study_methods, ',')) from public.study_sessions where user_id = '${A}'`)).toBe("1|retrieval");
    expect((await buildDrill(B)).plan.due).toEqual([]);
  });

  async function gradeOnScreen(prompt: string) {
    await waitFor(() => expect(screen.queryByText(prompt)).not.toBeNull(), { timeout: 20_000 });
    fireEvent.click(screen.getByRole("button", { name: "Reveal answer" }));
    await waitFor(() => expect(screen.queryByText("Answer.")).not.toBeNull(), { timeout: 20_000 });
    fireEvent.click(screen.getByRole("button", { name: /^Good/ }));
  }
  const promptOf = (card: string) => psql(`select prompt from public.cards where id = '${card}'`);

  it("an answer on a card that is not due is an ordinary review; a good one after misses of earlier days takes the idea off", async () => {
    const i = idea(A, book(A));
    missedTwice(A, i);
    render(createElement(Overlay, { open: true, drill: true, onClose: () => {} }));
    await gradeOnScreen(promptOf(i.card));
    await waitFor(() => expect(reviews(i.card)).toBe(3), { timeout: 20_000 });
    expect(psql(`select reps || '|' || last_rating || '|' || (due_at > now() + interval '1 day') from public.card_states where card_id = '${i.card}'`)).toBe("3|3|true");
    expect(psql(`select count(*) from public.reviews where card_id = '${i.card}' and session_id is not null`)).toBe("1");
    expect(await listed(A)).toEqual([]);
  });

  it("counted once, two tabs: a card answered elsewhere since the drill was made gets nothing more from this one", async () => {
    const i = idea(A, book(A));
    missedTwice(A, i);
    render(createElement(Overlay, { open: true, drill: true, onClose: () => {} }));
    await waitFor(() => expect(screen.queryByText(promptOf(i.card))).not.toBeNull(), { timeout: 20_000 });
    // the other tab
    const other = await buildDrill(A);
    await session.submitCardReview(client(A), { desiredRetention: 0.9, userId: A, currentState: await session.fetchCardState(client(A), A, i.card), cardId: i.card, sessionId: other.session.id, rating: 3, elapsedMs: 1, answeredText: "", aiFeedback: null, aiSuggestedRating: null, confidence: null, now: new Date() });
    await gradeOnScreen(promptOf(i.card));
    await waitFor(() => expect(screen.queryByText(ELSEWHERE)).not.toBeNull(), { timeout: 20_000 });
    expect(reviews(i.card)).toBe(3);
    expect(window.localStorage.getItem("self-mastery.session.offline-review-queue.v1") ?? "[]").toBe("[]");
  });

  it("counted once, at the very same moment: the database accepts only one next answer of a card", async () => {
    const i = idea(A, book(A));
    missedTwice(A, i);
    const built = await buildDrill(A);
    const current = await session.fetchCardState(client(A), A, i.card);
    const send = () => session.submitCardReview(client(A), { desiredRetention: 0.9, userId: A, currentState: current, cardId: i.card, sessionId: built.session.id, rating: 3, elapsedMs: 1, answeredText: "", aiFeedback: null, aiSuggestedRating: null, confidence: null, now: new Date() });
    const both = await Promise.allSettled([send(), send()]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(reviews(i.card)).toBe(3);
  });
});
