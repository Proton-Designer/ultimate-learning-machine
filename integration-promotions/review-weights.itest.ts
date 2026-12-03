// @vitest-environment jsdom
/**
 * The review screen and the server schedule a card with the same numbers (card "Review screen ignores the person's fitted weights"), on a local throwaway
 * database as TWO different people (scripts/test-promotions.sh).
 *
 * REAL: the database (row rules, submit_review), PostgREST, the app's session building, card reading, offline queue and server grading, and the REVIEW
 * SCREEN itself, clicked in a made-up page. FAKE: only the Next.js server-action wire (the screen's calls go straight to the same functions) and AI
 * feedback (none).
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { execFileSync } from "node:child_process";
import { createElement } from "react";
import { default_w } from "ts-fsrs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import { computeNextState, getScheduler, toFsrsCard, toRpcNextState } from "@/lib/self-mastery/fsrs-scheduler";
import type { Database } from "@/lib/supabase/database.types";

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-9999-0000-0000-00000000000a";
const B = "bbbbbbbb-9999-0000-0000-00000000000b";
/** A's own fitted weights: clearly not the library's, and inside its bounds. */
const TUNED = default_w.map((w, i) => (i === 2 ? w * 2 : i === 8 ? w + 0.4 : w));

type Db = SupabaseClient<Database>;
const client = (user: string, port = PORT) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${port}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, { sub: user, role: "authenticated" })}` } }) as unknown as Db;

const who = { user: A, db: null as unknown as Db, browser: null as unknown as Db };
let session: typeof import("@/lib/self-mastery/session/build-session");
let queue: typeof import("@/lib/self-mastery/session/offline-queue");
let Overlay: typeof import("@/components/self-mastery/session/retrieval-session-overlay").RetrievalSessionOverlay;

vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({
  loadTodaysSession: () => session.buildTodaysSession(who.db, { userId: who.user, localDate: new Date().toISOString().slice(0, 10), timezone: "UTC", now: new Date() }),
  revealCardAnswer: (id: string) => session.fetchCardAnswer(who.db, id),
  revealLessonContext: (id: string) => session.fetchLessonContext(who.db, id),
  fetchCurrentCardState: (id: string) => session.fetchCardState(who.db, who.user, id),
  finishSession: () => new Promise(() => {}),
  logSelfExplanation: async () => {},
  revalidateAfterReview: async () => {},
}));
vi.mock("@/app/(app)/personal/answer-feedback-actions", () => ({ getAnswerFeedback: async () => null, getCardFeedbackState: async () => ({ notes: [], pending: false }), markCardFeedbackSeen: async () => {} }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => who.browser }));

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function psqlAs(user: string, sql: string): string {
  return psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
}

let n = 0;
const uuid = () => `${(++n).toString(16).padStart(8, "0")}-9999-4000-8000-000000000001`;
/** One card of one lesson of a new book, last answered three days ago; `due` false keeps it out of today's session. */
function card(user: string, due: boolean): { id: string; prompt: string } {
  const book = uuid();
  const section = uuid();
  const chunk = uuid();
  const lesson = uuid();
  const id = uuid();
  const prompt = `Question ${n}?`;
  psqlAs(
    user,
    `insert into public.books (id, title, status) values ('${book}', 'Book', 'ready');
     insert into public.book_sections (id, book_id, title) values ('${section}', '${book}', 'S');
     insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${section}', 't');
     insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, provenance_quote) values ('${lesson}', '${book}', '${section}', '${chunk}', 'Idea', 'c', 'q');
     insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${id}', '${lesson}', '${book}', 'free_recall', '${prompt}', 'Answer.');
     insert into public.card_states (card_id, user_id, book_id, state) values ('${id}', '${user}', '${book}', 'new')`,
  );
  psql(`update public.lessons set status = 'active' where id = '${lesson}';
    update public.card_states set state = 'review', stability = 5, difficulty = 5, reps = 2, learning_steps = 0, last_rating = 3,
      last_review_at = now() - interval '3 days', due_at = now() ${due ? "- interval '1 day'" : "+ interval '9 days'"} where card_id = '${id}'`);
  return { id, prompt };
}
const stored = (cardId: string) => psql(`select stability_after || '|' || difficulty_after || '|' || scheduled_days || '|' || state_after || '|' || learning_steps_after from public.reviews where card_id = '${cardId}' order by reviewed_at desc limit 1`);
const reviews = (cardId: string) => Number(psql(`select count(*) from public.reviews where card_id = '${cardId}'`));
const setWeights = (user: string, w: readonly number[]) =>
  psql(`insert into public.fsrs_user_parameters (user_id, weights, trained_at, review_count_at_train) values ('${user}', '{${w.join(",")}}', now(), 1000)
    on conflict (user_id) do update set weights = excluded.weights`);

/** The server's own grading of a card (what the feed and the final test use too), answered Good. */
async function serverGrades(db: Db, user: string, cardId: string): Promise<void> {
  const { desiredRetention } = await session.loadSessionSettings(db, user);
  await session.submitCardReview(db, {
    desiredRetention,
    userId: user,
    currentState: await session.fetchCardState(db, user, cardId),
    cardId,
    sessionId: psql(`select id from public.study_sessions where user_id = '${user}' limit 1`),
    rating: 3,
    elapsedMs: 1,
    answeredText: "",
    aiFeedback: null,
    aiSuggestedRating: null,
    confidence: null,
    now: new Date(),
  });
}
/** Opens the real review screen and answers the one due card Good. */
async function screenGrades(prompt: string): Promise<void> {
  render(createElement(Overlay, { open: true, onClose: () => {} }));
  await waitFor(() => expect(screen.queryByText(prompt)).not.toBeNull(), { timeout: 20_000 });
  fireEvent.click(screen.getByRole("button", { name: "Reveal answer" }));
  await waitFor(() => expect(screen.queryByText("Answer.")).not.toBeNull(), { timeout: 20_000 });
  fireEvent.click(screen.getByRole("button", { name: /^Good/ }));
}
const leaveQueue = (cardId: string) => psql(`update public.card_states set due_at = now() + interval '9 days' where card_id = '${cardId}'`);

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@weights.test'), ('${B}', 'b@weights.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  psql(`update public.user_settings set desired_retention = 0.85 where user_id = '${A}'`);
  setWeights(A, TUNED);
  session = await import("@/lib/self-mastery/session/build-session");
  queue = await import("@/lib/self-mastery/session/offline-queue");
  Overlay = (await import("@/components/self-mastery/session/retrieval-session-overlay")).RetrievalSessionOverlay;
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});
beforeEach(() => window.localStorage.clear());
afterEach(() => cleanup());

function signIn(user: string) {
  who.user = user;
  who.db = client(user);
  who.browser = client(user);
}

describe("the review screen and the server schedule with the same numbers", () => {
  it.each([
    ["a person with fitted weights and their own retention", A],
    ["a person without fitted weights", B],
  ])("%s", async (_name, user) => {
    signIn(user);
    const onScreen = card(user, true);
    const onServer = card(user, false);
    await screenGrades(onScreen.prompt);
    await waitFor(() => expect(reviews(onScreen.id)).toBe(1), { timeout: 20_000 });
    await serverGrades(who.db, user, onServer.id);
    expect(stored(onScreen.id)).toBe(stored(onServer.id));
    leaveQueue(onScreen.id);
  });

  it("the fitted weights really change the numbers here (so the comparison above can tell them apart)", () => {
    const now = new Date();
    const state = { stability: 5, difficulty: 5, dueAt: now.toISOString(), reps: 2, lapses: 0, state: "review" as const, lastReviewAt: new Date(now.getTime() - 3 * 86_400_000).toISOString(), learningSteps: 0 };
    const next = (w?: readonly number[]) => computeNextState(getScheduler(0.85, w), toFsrsCard(state, now), 3, now).card.stability;
    expect(Math.abs(next(TUNED) - next())).toBeGreaterThan(1);
  });

  it("an answer that cannot be sent is kept with the server's numbers, and is saved with those even if the weights change meanwhile", async () => {
    signIn(A);
    who.browser = client(A, 1); // nothing listens there: sending fails, as without a network
    const onScreen = card(A, true);
    const onServer = card(A, false);
    await screenGrades(onScreen.prompt);
    await waitFor(async () => expect(await queue.loadPendingReviews(queue.localStorageAdapter)).toHaveLength(1), { timeout: 20_000 });
    const [kept] = await queue.loadPendingReviews(queue.localStorageAdapter);
    expect(reviews(onScreen.id)).toBe(0);
    await serverGrades(client(A), A, onServer.id);
    expect(Number(kept!.nextState.stability).toPrecision(5)).toBe(Number(stored(onServer.id).split("|")[0]).toPrecision(5));
    setWeights(A, default_w);
    try {
      await queue.replayPendingReviews(client(A), queue.localStorageAdapter, psql(`select id from public.study_sessions where user_id = '${A}' limit 1`));
      expect(stored(onScreen.id)).toBe(stored(onServer.id));
      expect(await queue.loadPendingReviews(queue.localStorageAdapter)).toEqual([]);
    } finally {
      setWeights(A, TUNED);
      leaveQueue(onScreen.id);
    }
  });

  it("an answer already waiting on the device (worked out without the weights) keeps its saved numbers", async () => {
    signIn(A);
    const waiting = card(A, false);
    const now = new Date();
    const old = toRpcNextState(computeNextState(getScheduler(0.85), toFsrsCard(await session.fetchCardState(who.db, A, waiting.id), now), 3, now).card);
    await queue.enqueuePendingReview(queue.localStorageAdapter, { id: "waiting-1", cardId: waiting.id, rating: 3, elapsedMs: 5, answeredText: "", aiFeedback: null, aiSuggestedRating: null, confidence: null, nextState: old });
    await session.startTodaysSession(who.db, now.toISOString().slice(0, 10));
    await queue.replayPendingReviews(who.db, queue.localStorageAdapter, psql(`select id from public.study_sessions where user_id = '${A}' limit 1`));
    expect(Number(stored(waiting.id).split("|")[0]).toPrecision(5)).toBe(old.stability!.toPrecision(5));
  });

  it("a session carries only the person's own weights", async () => {
    const build = (user: string) => session.buildTodaysSession(client(user), { userId: user, localDate: new Date().toISOString().slice(0, 10), timezone: "UTC", now: new Date() });
    const mine = await build(A);
    expect(mine.fsrsWeights).toHaveLength(default_w.length);
    mine.fsrsWeights!.forEach((w, i) => expect(w).toBeCloseTo(TUNED[i]!, 4));
    expect((await build(B)).fsrsWeights).toBeNull();
    // asking as B for A's session: the row rule gives B nothing of A's weights
    expect((await client(B).from("fsrs_user_parameters").select("weights").eq("user_id", A)).data).toEqual([]);
  });
});
