/**
 * A book's final test (card F7, database file 20261203000400) on a local throwaway database, as TWO different people, a connector session and a
 * signed-out visitor (scripts/test-promotions.sh).
 *
 * REAL: the database (functions, row rules, foreign keys, limits, submit_review), PostgREST, the app's own reading and answer-saving code with the real
 * scheduler, each called with that caller's own database client. Nothing is faked; the final test uses no AI.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { signJwt } from "../integration/fake-services";
import { eightInTen, GOT_IT_RATING, MAX_QUESTIONS, MIN_IDEAS, WAIT_HOURS } from "@/lib/self-mastery/book-test/rules";
import type { Database } from "@/lib/supabase/database.types";

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-6666-0000-0000-00000000000a";
const B = "bbbbbbbb-6666-0000-0000-00000000000b";
const FILE = "supabase/migrations/20261203000400_book_tests.sql";
const SURE_FILE = "supabase/migrations/20261203001600_test_answer_confidence.sql";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function psqlAs(user: string, sql: string): string {
  return psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
}
let holds = 0;
/**
 * Runs one statement as this person and keeps its transaction OPEN for a few seconds, so that a second caller really arrives while the first is still being
 * saved. `holding` resolves once the statement is through and the transaction is waiting; `done` resolves with the output after the commit.
 */
function holdingAs(user: string, sql: string): { holding: Promise<void>; done: Promise<string> } {
  const mark = `held_${++holds}`;
  const child = spawn("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1"], { stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => (out += String(d)));
  child.stderr.on("data", (d) => (err += String(d)));
  const done = new Promise<string>((resolve, reject) => child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(err)))));
  child.stdin.end(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true);
${sql};
select pg_sleep(3) as ${mark};
commit;
`);
  const holding = (async () => {
    for (let i = 0; i < 100; i++) {
      if (psql(`select count(*) from pg_stat_activity where wait_event = 'PgSleep' and query like '%${mark}%'`) === "1") return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`the held transaction never got there: ${err}`);
  })();
  return { holding, done };
}
const client = (claims: Record<string, string>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;

let server: SupabaseClient<Database>;
let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let connectorA: SupabaseClient<Database>;
let anon: SupabaseClient<Database>;
let store: typeof import("@/lib/self-mastery/book-test/store");
let answers: typeof import("@/lib/self-mastery/book-test/answer");

let n = 0;
const uuid = () => `${(++n).toString(16).padStart(8, "0")}-6666-4000-8000-000000000001`;

type CardKind = "free_recall" | "why" | "application" | "cloze";
interface Lesson {
  id: string;
  cards: Record<string, string>;
}
/** A lesson with the named cards, all new (never answered). */
function lesson(user: string, book: string, kinds: CardKind[] = ["free_recall"]): Lesson {
  const section = uuid();
  const chunk = uuid();
  const id = uuid();
  psqlAs(
    user,
    `insert into public.book_sections (id, book_id, title) values ('${section}', '${book}', 'S');
     insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${section}', 't');
     insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, provenance_quote) values ('${id}', '${book}', '${section}', '${chunk}', 'Idea ${n}', 'c', 'q')`,
  );
  psql(`update public.lessons set status = 'active', rank = ${n} where id = '${id}'`);
  const cards: Record<string, string> = {};
  for (const kind of kinds) {
    const card = uuid();
    psqlAs(user, `insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${card}', '${id}', '${book}', '${kind}', 'Question ${n}?', 'Answer ${n}.');
      insert into public.card_states (card_id, user_id, book_id, state) values ('${card}', '${user}', '${book}', 'new')`);
    cards[kind] = card;
  }
  return { id, cards };
}
/** As if the card had been reviewed three days ago with this rating. */
function reviewed(card: string, rating: 1 | 2 | 3 | 4 = 3) {
  psql(`update public.card_states set state = 'review', stability = 5, difficulty = 5, reps = 2, learning_steps = 0, last_rating = ${rating},
    last_review_at = now() - interval '3 days', due_at = now() + interval '2 days' where card_id = '${card}'`);
}
function book(user: string, ideas = 0, learned = 0): { id: string; lessons: Lesson[] } {
  const id = uuid();
  psqlAs(user, `insert into public.books (id, title, status) values ('${id}', 'Book', 'ready')`);
  const lessons = Array.from({ length: ideas }, () => lesson(user, id));
  lessons.slice(0, learned).forEach((l) => reviewed(l.cards.free_recall!));
  return { id, lessons };
}

const start = (db: SupabaseClient<Database>, bookId: string) => db.rpc("start_book_test", { p_book_id: bookId });
async function started(db: SupabaseClient<Database>, bookId: string): Promise<string> {
  const { data, error } = await start(db, bookId);
  if (error) throw error;
  return data;
}
const asked = (test: string) => psql(`select coalesce(string_agg(card_id::text, ',' order by position), '') from public.book_test_questions where test_id = '${test}'`).split(",").filter(Boolean);
const reviews = (card: string) => Number(psql(`select count(*) from public.reviews where card_id = '${card}'`));
const state = (card: string) => psql(`select reps || '|' || coalesce(last_rating, 0) || '|' || state || '|' || (due_at > now())::text from public.card_states where card_id = '${card}'`);
const answer = (db: SupabaseClient<Database>, user: string, testId: string, cardId: string, rating: 1 | 2 | 3 | 4) => answers.saveTestAnswer(db, user, { testId, cardId, rating, elapsedMs: 1234, answeredText: "mine" });
/** Answers every question; the first `wrong` of them with Again. */
async function sit(testId: string, wrong: number) {
  const cards = asked(testId);
  let last = { status: "", finished: false } as { status: string; finished: boolean };
  for (const [i, card] of cards.entries()) last = await answer(dbA, A, testId, card, i < wrong ? 1 : 3);
  return last;
}
const row = (test: string) => psql(`select coalesce(passed::text, 'open') from public.book_tests where id = '${test}'`);

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@booktest.test'), ('${B}', 'b@booktest.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  connectorA = client({ sub: A, role: "authenticated", ulm_connector: "true" });
  anon = client({ role: "anon" });
  server = client({ role: "service_role" });
  store = await import("@/lib/self-mastery/book-test/store");
  answers = await import("@/lib/self-mastery/book-test/answer");
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("when the final test is offered", () => {
  it("too few ideas, then locked with what is missing, then ready at 8 in 10", async () => {
    const small = book(A, 2, 2);
    expect(await store.loadBookTestState(dbA, A, small.id)).toEqual({ kind: "too_few", ideas: 2 });
    expect((await start(dbA, small.id)).error?.message).toMatch(/not ready/);
    const b = book(A, 10, 7);
    expect(await store.loadBookTestState(dbA, A, b.id)).toEqual({ kind: "locked", ideas: 10, learned: 7, needed: 8, missed: [] });
    expect((await start(dbA, b.id)).error?.message).toMatch(/not ready/);
    reviewed(b.lessons[7]!.cards.free_recall!, 2); // Hard does not count
    expect(await store.loadBookTestState(dbA, A, b.id)).toMatchObject({ kind: "locked", learned: 7 });
    reviewed(b.lessons[7]!.cards.free_recall!, 4);
    expect(await store.loadBookTestState(dbA, A, b.id)).toEqual({ kind: "ready", questions: 8, missed: [] });
  });

  it("the database's numbers are the ones the screen words use", () => {
    for (const ideas of [3, 4, 5, 9, 10, 11, 14, 25]) expect(Number(psql(`select greatest(${MIN_IDEAS}, ceil(${ideas} * 0.8))`))).toBe(Math.max(MIN_IDEAS, eightInTen(ideas)));
    expect([GOT_IT_RATING, MAX_QUESTIONS, WAIT_HOURS]).toEqual([3, 12, 24]);
  });

  it("archived lessons and lessons with only paused cards are no ideas; a paused card is never what makes an idea learned", async () => {
    const b = book(A, 5, 5);
    psql(`update public.lessons set status = 'archived' where id = '${b.lessons[0]!.id}'`);
    psql(`update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id = '${b.lessons[1]!.cards.free_recall}'`);
    const unlearned = lesson(A, b.id, ["free_recall", "why"]);
    reviewed(unlearned.cards.why!);
    psql(`update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id = '${unlearned.cards.why}'`);
    expect(await store.loadBookTestState(dbA, A, b.id)).toMatchObject({ kind: "locked", ideas: 4, learned: 3, needed: 4 });
  });

  it("another person's book, a binned one and one still processing: nothing to see, nothing to start", async () => {
    const b = book(A, 4, 4);
    expect(await store.loadBookTestState(dbB, B, b.id)).toEqual({ kind: "none" });
    expect((await start(dbB, b.id)).error?.message).toMatch(/not available/);
    psql(`update public.books set deleted_at = now() where id = '${b.id}'`);
    expect(await store.loadBookTestState(dbA, A, b.id)).toEqual({ kind: "none" });
    expect((await start(dbA, b.id)).error?.message).toMatch(/not available/);
    psql(`update public.books set deleted_at = null, status = 'processing' where id = '${b.id}'`);
    expect((await start(dbA, b.id)).error?.message).toMatch(/not available/);
    expect(await store.loadTestPage(dbA, A, b.id)).toBeNull();
    expect(psql(`select count(*) from public.book_tests where book_id = '${b.id}'`)).toBe("0");
  });
});

describe("starting", () => {
  it("asks at most 12 learned ideas, one question each, never a paused card, never a scenario its recall has not opened", async () => {
    const b = book(A);
    const learned: Lesson[] = Array.from({ length: 16 }, () => lesson(A, b.id, ["free_recall", "why", "application"]));
    for (const l of learned) {
      reviewed(l.cards.free_recall!);
      // the why card is never answered: so the scenario is still closed
    }
    lesson(A, b.id); // not learned
    const test = await started(dbA, b.id);
    const cards = asked(test);
    expect(cards).toHaveLength(MAX_QUESTIONS);
    expect(new Set(cards).size).toBe(MAX_QUESTIONS);
    const allowed = new Set(learned.map((l) => l.cards.free_recall));
    for (const c of cards) expect(allowed.has(c)).toBe(true);
    expect(psql(`select count(distinct lesson_id) from public.book_test_questions where test_id = '${test}'`)).toBe(String(MAX_QUESTIONS));
  });

  // The questions are drawn at random, so this book is built to leave nothing to luck: it has fewer ideas than a test asks (so every idea that may be asked
  // is), and each learned idea has exactly ONE card that may be asked beside the ones that may not. Eight tests in a row give a wrong card 72 draws.
  it("never an idea that is not learned, never a paused card, never a closed scenario: every test asks exactly the same cards", async () => {
    const b = book(A);
    const learned = Array.from({ length: 9 }, () => lesson(A, b.id, ["free_recall", "why", "application", "cloze"]));
    for (const l of learned) {
      reviewed(l.cards.free_recall!);
      reviewed(l.cards.cloze!); // met and answered well, then paused
      psql(`update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id = '${l.cards.cloze}'`);
      // why is never answered: so it is not met, and the scenario is closed
    }
    // two ideas answered with Hard only: their card is met, the idea is not learned
    for (let i = 0; i < 2; i++) reviewed(lesson(A, b.id).cards.free_recall!, 2);
    const allowed = learned.map((l) => l.cards.free_recall!).sort();
    for (let i = 0; i < 8; i++) {
      const test = await started(dbA, b.id);
      expect(asked(test).sort()).toEqual(allowed);
      psql(`delete from public.book_tests where id = '${test}'`);
    }
  });

  it("a scenario question that recall and why have opened can be asked, and paused cards cannot", async () => {
    const b = book(A);
    const lessons = Array.from({ length: 3 }, () => lesson(A, b.id, ["free_recall", "why", "application"]));
    for (const l of lessons) {
      reviewed(l.cards.free_recall!);
      reviewed(l.cards.why!);
      psql(`update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id in ('${l.cards.free_recall}', '${l.cards.why}')`);
      reviewed(l.cards.application!);
      psql(`update public.card_states set state = 'new', reps = 0, last_rating = null, stability = null, difficulty = null, last_review_at = null, due_at = null where card_id = '${l.cards.application}'`);
    }
    // only the (new) scenario card is not paused: it makes no idea learned
    expect((await start(dbA, b.id)).error?.message).toMatch(/not ready/);
    psql(`update public.cards set suspended_at = null, suspended_reason = null where book_id = '${b.id}'`);
    psql(`update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id in (${lessons.map((l) => `'${l.cards.free_recall}'`).join(",")})`);
    // now why (answered well) and the new scenario are open; always twelve tests, so that a paused card that could be drawn would be
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const test = await started(dbA, b.id);
      for (const c of asked(test)) seen.add(psql(`select prompt_type from public.cards where id = '${c}'`));
      psql(`delete from public.book_tests where id = '${test}'`);
    }
    expect([...seen].sort()).toEqual(["application", "why"]);
  });

  it("a second press, also at the same moment, continues the same test", async () => {
    const b = book(A, 5, 5);
    const [x, y, z] = await Promise.all([started(dbA, b.id), started(dbA, b.id), started(dbA, b.id)]);
    expect(new Set([x, y, z]).size).toBe(1);
    expect(await started(dbA, b.id)).toBe(x);
    expect(psql(`select count(*) || '|' || (select count(*) from public.book_test_questions where test_id = '${x}') from public.book_tests where book_id = '${b.id}'`)).toBe("1|5");
    expect(await store.loadBookTestState(dbA, A, b.id)).toEqual({ kind: "open", testId: x });
  });

  it("a start that arrives while another start is still being saved waits for it and gets the same test", async () => {
    const b = book(A, 3, 3);
    const first = holdingAs(A, `select public.start_book_test('${b.id}')`);
    await first.holding;
    const second = await started(dbA, b.id);
    expect(await first.done).toContain(second);
  });

  it("there is never a second unfinished test of one book, whoever writes", () => {
    const b = book(A, 3, 3);
    expect(() => psql(`insert into public.book_tests (user_id, book_id) values ('${A}', '${b.id}'), ('${A}', '${b.id}')`)).toThrow(/book_tests_one_open_idx/);
  });
});

describe("answering", () => {
  it("one answer is one ordinary review that moves the card's schedule; the questions come without their answers", async () => {
    const b = book(A, 5, 5);
    const test = await started(dbA, b.id);
    const page = await store.loadTestPage(dbA, A, b.id);
    expect(page).toMatchObject({ kind: "running", total: 5, answered: 0 });
    expect(JSON.stringify(page)).not.toContain("Answer ");
    const card = asked(test)[0]!;
    const before = reviews(card);
    expect(await answer(dbA, A, test, card, 4)).toEqual({ status: "recorded", finished: false });
    expect(reviews(card)).toBe(before + 1);
    expect(state(card)).toBe("3|4|review|true");
    expect(psql(`select coalesce(session_id::text, 'none') || '|' || rating || '|' || answered_text || '|' || elapsed_ms from public.reviews where card_id = '${card}' order by reviewed_at desc limit 1`)).toBe("none|4|mine|1234");
    expect(await store.loadTestPage(dbA, A, b.id)).toMatchObject({ kind: "running", answered: 1 });
  });

  it("works for a person whose settings row was never made, and leaves a chosen setting alone", async () => {
    const b = book(A, 3, 3);
    const test = await started(dbA, b.id);
    const [c1, c2] = asked(test);
    psql(`delete from public.user_settings where user_id = '${A}'`);
    expect(await answer(dbA, A, test, c1!, 3)).toEqual({ status: "recorded", finished: false });
    psql(`update public.user_settings set desired_retention = 0.77 where user_id = '${A}'`);
    expect(await answer(dbA, A, test, c2!, 3)).toEqual({ status: "recorded", finished: false });
    expect(psql(`select desired_retention::numeric(3,2) from public.user_settings where user_id = '${A}'`)).toBe("0.77");
    expect(Number(psql(`select request_retention::numeric(3,2) from public.reviews where card_id = '${c2}' order by reviewed_at desc limit 1`))).toBe(0.77);
    psql(`update public.user_settings set desired_retention = default where user_id = '${A}'`);
  });

  it("never counted twice: a retry, another rating, two at the same moment", async () => {
    const b = book(A, 5, 5);
    const test = await started(dbA, b.id);
    const [first, second] = asked(test);
    await answer(dbA, A, test, first!, 3);
    const once = [reviews(first!), state(first!)];
    expect(await answer(dbA, A, test, first!, 3)).toEqual({ status: "already", finished: false });
    expect(await answer(dbA, A, test, first!, 1)).toEqual({ status: "already", finished: false });
    expect([reviews(first!), state(first!)]).toEqual(once);
    expect(psql(`select rating from public.book_test_questions where test_id = '${test}' and card_id = '${first}'`)).toBe("3");
    const before = reviews(second!);
    const both = await Promise.all([answer(dbA, A, test, second!, 3), answer(dbA, A, test, second!, 1), answer(dbA, A, test, second!, 4)]);
    expect(both.map((r) => r.status).sort()).toEqual(["already", "already", "recorded"]);
    expect(reviews(second!)).toBe(before + 1);
  });

  it("the last two answered at the same moment (two tabs): the test is finished and decided", async () => {
    for (let round = 0; round < 4; round++) {
      const b = book(A, 4, 4);
      const test = await started(dbA, b.id);
      const cards = asked(test);
      for (const c of cards.slice(0, 2)) await answer(dbA, A, test, c, 3);
      const both = await Promise.all(cards.slice(2).map((c) => answer(dbA, A, test, c, 3)));
      expect(both.map((r) => r.finished).sort()).toEqual([false, true]);
      expect(row(test)).toBe("true");
    }
  });

  it("one of the last two arrives while the other is still being saved: the test is finished all the same", async () => {
    const b = book(A, 3, 3);
    const test = await started(dbA, b.id);
    const [c1, c2, c3] = asked(test);
    await answer(dbA, A, test, c1!, 3);
    const next = "jsonb_build_object('reps', 3, 'stability', 5, 'difficulty', 5, 'due_at', now() + interval '3 days', 'state', 'review', 'learning_steps', 0)";
    const first = holdingAs(A, `select public.answer_book_test('${test}', '${c2}', 3::smallint, 1, '', ${next})`);
    await first.holding;
    expect(await answer(dbA, A, test, c3!, 3)).toEqual({ status: "recorded", finished: true });
    await first.done;
    expect(row(test)).toBe("true");
  });

  it("the same question again, arriving while the first answer is still being saved, waits and is told it is already saved", async () => {
    const b = book(A, 3, 3);
    const test = await started(dbA, b.id);
    const card = asked(test)[0]!;
    const next = { reps: 3, stability: 5, difficulty: 5, due_at: new Date(Date.now() + 3 * 86_400_000).toISOString(), state: "review", learning_steps: 0 };
    const first = holdingAs(A, `select public.answer_book_test('${test}', '${card}', 3::smallint, 1, '', '${JSON.stringify(next)}'::jsonb)`);
    await first.holding;
    const before = reviews(card);
    const second = await dbA.rpc("answer_book_test", { p_test_id: test, p_card_id: card, p_rating: 1, p_elapsed_ms: 1, p_answered_text: "", p_next_state: next });
    await first.done;
    expect(second.error).toBeNull();
    expect(second.data).toEqual({ status: "already", finished: false });
    expect(reviews(card)).toBe(before + 1);
  });

  it("a start that arrives while the failing last answer is still being saved waits for it, and is told to wait", async () => {
    const b = book(A, 3, 3);
    const test = await started(dbA, b.id);
    const [c1, c2, c3] = asked(test);
    await answer(dbA, A, test, c1!, 1);
    await answer(dbA, A, test, c2!, 1);
    const next = "jsonb_build_object('reps', 3, 'stability', 1, 'difficulty', 5, 'due_at', now() + interval '1 day', 'state', 'relearning', 'learning_steps', 0)";
    const last = holdingAs(A, `select public.answer_book_test('${test}', '${c3}', 1::smallint, 1, '', ${next})`);
    await last.holding;
    expect((await start(dbA, b.id)).error?.message).toMatch(/start_book_test: wait/);
    await last.done;
    expect(row(test)).toBe("false");
  });

  it("a card paused while the test is open (its lesson was adopted) can still be answered: the test never gets stuck", async () => {
    const b = book(A, 4, 4);
    const test = await started(dbA, b.id);
    const cards = asked(test);
    psql(`update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id in ('${cards[0]}', '${cards[3]}')`);
    const page = await store.loadTestPage(dbA, A, b.id);
    expect(page).toMatchObject({ kind: "running", total: 4, answered: 0 });
    for (const c of cards) await answer(dbA, A, test, c, 3);
    expect(row(test)).toBe("true");
    expect(reviews(cards[0]!)).toBe(1);
  });

  it("a card reviewed elsewhere in between: the next date is computed again, and it is saved once", async () => {
    const b = book(A, 5, 5);
    const test = await started(dbA, b.id);
    const card = asked(test)[0]!;
    let calls = 0;
    const racing = new Proxy(dbA, {
      get: (target, key) =>
        key === "rpc"
          ? (...args: Parameters<typeof dbA.rpc>) => {
              if (++calls === 1) psql(`update public.card_states set reps = reps + 1 where card_id = '${card}'`);
              return target.rpc(...args);
            }
          : Reflect.get(target, key, target),
    });
    const before = reviews(card);
    expect(await answer(racing, A, test, card, 3)).toEqual({ status: "recorded", finished: false });
    expect([calls, reviews(card) - before, state(card).split("|")[0]]).toEqual([2, 1, "4"]);
  });

  it("passes with 8 in 10 Good or Easy: mastered, with the date, and not offered again", async () => {
    const b = book(A, 5, 5);
    const test = await started(dbA, b.id);
    expect(await sit(test, 1)).toEqual({ status: "recorded", finished: true });
    expect(row(test)).toBe("true");
    const s = await store.loadBookTestState(dbA, A, b.id);
    expect(s.kind).toBe("mastered");
    expect(await store.loadTestPage(dbA, A, b.id)).toMatchObject({ kind: "result", passed: true, total: 5, right: 4, missed: [{ title: expect.stringMatching(/^Idea/) }] });
    expect((await start(dbA, b.id)).error?.message).toMatch(/already mastered/);
    expect((await store.loadMasteredBooks(dbA, A, [b.id])).get(b.id)).toBeTruthy();
    expect(await answer(dbA, A, test, asked(test)[0]!, 1)).toEqual({ status: "already", finished: true });
    expect(row(test)).toBe("true");
  });

  it("Hard is not right: two Hard out of five do not pass", async () => {
    const b = book(A, 5, 5);
    const test = await started(dbA, b.id);
    for (const [i, card] of asked(test).entries()) await answer(dbA, A, test, card, i < 2 ? 2 : 3);
    expect(row(test)).toBe("false");
    expect(await store.loadTestPage(dbA, A, b.id)).toMatchObject({ kind: "result", passed: false, total: 5, right: 3 });
  });

  it("fails below that: the missed ideas, a wait of 24 hours, then another try", async () => {
    const b = book(A, 5, 5);
    const test = await started(dbA, b.id);
    await sit(test, 2);
    expect(row(test)).toBe("false");
    const waiting = await store.loadBookTestState(dbA, A, b.id);
    expect(waiting).toMatchObject({ kind: "waiting" });
    if (waiting.kind !== "waiting") return;
    expect(waiting.missed).toHaveLength(2);
    // what the screen says about another try is true here: 3 of 5 are learned, 4 are needed
    expect(waiting.toGo).toBe(1);
    expect(await store.loadTestPage(dbA, A, b.id)).toMatchObject({ kind: "result", passed: false, toGo: 1 });
    expect((Date.parse(waiting.retryAt) - Date.now()) / 3_600_000).toBeCloseTo(24, 1);
    expect((await start(dbA, b.id)).error?.message).toMatch(/start_book_test: wait/);
    psql(`update public.book_tests set started_at = started_at - interval '23 hours 59 minutes', finished_at = finished_at - interval '23 hours 59 minutes' where id = '${test}'`);
    expect((await start(dbA, b.id)).error?.message).toMatch(/wait/);
    psql(`update public.book_tests set started_at = started_at - interval '2 minutes', finished_at = finished_at - interval '2 minutes' where id = '${test}'`);
    // the two missed ideas were rated Again: they are no longer learned until reviewed again
    expect(await store.loadBookTestState(dbA, A, b.id)).toMatchObject({ kind: "locked", learned: 3, needed: 4 });
    for (const c of asked(test).slice(0, 2)) psql(`update public.card_states set last_rating = 3 where card_id = '${c}'`);
    expect(await store.loadBookTestState(dbA, A, b.id)).toMatchObject({ kind: "ready", questions: 5 });
    const again = await started(dbA, b.id);
    expect(again).not.toBe(test);
    expect(await sit(again, 0)).toMatchObject({ finished: true });
    expect(row(again)).toBe("true");
  });
});

describe("who may do what", () => {
  let b: { id: string };
  let test: string;
  let card: string;
  beforeAll(async () => {
    b = book(A, 4, 4);
    test = await started(dbA, b.id);
    card = asked(test)[0]!;
  });
  const whole = () => psql(`select (select count(*) from public.book_tests where book_id = '${b.id}') || '|' || (select count(*) from public.book_test_questions where test_id = '${test}' and rating is not null) || '|' || coalesce((select passed::text from public.book_tests where id = '${test}'), 'open') || '|' || (select count(*) from public.reviews where book_id = '${b.id}')`);

  it("nobody can write the tables: not even the owner can say a book is mastered", async () => {
    const mine = whole();
    expect((await dbA.from("book_tests").update({ passed: true, finished_at: new Date().toISOString() }).eq("id", test)).error?.code).toBe("42501");
    expect((await dbA.from("book_tests").insert({ user_id: A, book_id: b.id, passed: true, finished_at: new Date().toISOString() })).error?.code).toBe("42501");
    expect((await dbA.from("book_tests").delete().eq("id", test)).error?.code).toBe("42501");
    expect((await dbA.from("book_test_questions").update({ rating: 4, answered_at: new Date().toISOString() }).eq("test_id", test)).error?.code).toBe("42501");
    expect((await dbA.from("book_test_questions").delete().eq("test_id", test)).error?.code).toBe("42501");
    const other = book(A, 1, 1);
    expect((await dbA.rpc("answer_book_test", { p_test_id: test, p_card_id: other.lessons[0]!.cards.free_recall!, p_rating: 4, p_elapsed_ms: 1, p_answered_text: "", p_next_state: {} })).error?.message).toMatch(/not a question of this test/);
    expect(whole()).toBe(mine);
  });

  it("another person reads nothing and cannot answer or start", async () => {
    const mine = whole();
    expect((await dbB.from("book_tests").select("*")).data).toEqual([]);
    expect((await dbB.from("book_test_questions").select("*")).data).toEqual([]);
    await expect(answer(dbB, B, test, card, 3)).rejects.toMatchObject({ message: expect.stringMatching(/test not found|card_states|JSON|coerce/i) });
    expect((await dbB.rpc("answer_book_test", { p_test_id: test, p_card_id: card, p_rating: 3, p_elapsed_ms: 1, p_answered_text: "", p_next_state: {} })).error?.message).toMatch(/test not found/);
    expect((await start(dbB, b.id)).error?.message).toMatch(/not available/);
    expect(whole()).toBe(mine);
  });

  it("a connector session sees no test and can neither start nor answer", async () => {
    const mine = whole();
    expect((await connectorA.from("book_tests").select("*")).data).toEqual([]);
    expect((await connectorA.from("book_test_questions").select("*")).data).toEqual([]);
    expect((await start(connectorA, b.id)).error).toMatchObject({ code: "42501", message: expect.stringMatching(/not for connector sessions/) });
    const direct = await connectorA.rpc("answer_book_test", { p_test_id: test, p_card_id: card, p_rating: 4, p_elapsed_ms: 1, p_answered_text: "", p_next_state: { reps: 3, stability: 9, difficulty: 5, due_at: new Date(Date.now() + 86_400_000).toISOString(), state: "review", learning_steps: 0 } });
    expect(direct.error).toMatchObject({ code: "42501", message: expect.stringMatching(/not for connector sessions/) });
    expect(whole()).toBe(mine);
  });

  it("a signed-out visitor has no rights at all", async () => {
    for (const table of ["book_tests", "book_test_questions"] as const) expect((await anon.from(table).select("*")).error?.code).toBe("42501");
    expect((await start(anon, b.id)).error?.code).toBe("42501");
    expect((await anon.rpc("book_test_overview", { p_book_id: b.id })).error?.code).toBe("42501");
    expect((await anon.rpc("book_test_ideas", { p_book_id: b.id })).error?.code).toBe("42501");
    expect((await anon.rpc("answer_book_test", { p_test_id: test, p_card_id: card, p_rating: 3, p_elapsed_ms: 1, p_answered_text: "", p_next_state: {} })).error?.code).toBe("42501");
  });

  it("a rating outside 1 to 4 and a bad next state save nothing", async () => {
    const mine = whole();
    const bad = { p_test_id: test, p_card_id: card, p_elapsed_ms: 1, p_answered_text: "" };
    expect((await dbA.rpc("answer_book_test", { ...bad, p_rating: 5, p_next_state: {} })).error?.message).toMatch(/rating must be 1..4/);
    expect((await dbA.rpc("answer_book_test", { ...bad, p_rating: 3, p_next_state: { reps: 99 } })).error?.message).toMatch(/submit_review/);
    expect(whole()).toBe(mine);
  });

  it("a book moved to the bin: no more answers, the test stays and goes on when the book is back", async () => {
    psql(`update public.books set deleted_at = now() where id = '${b.id}'`);
    await expect(answer(dbA, A, test, card, 3)).rejects.toMatchObject({ message: expect.stringMatching(/book not available/) });
    psql(`update public.books set deleted_at = null where id = '${b.id}'`);
    expect(await answer(dbA, A, test, card, 3)).toMatchObject({ status: "recorded" });
  });
});

describe("even the server key cannot mix two people", () => {
  // each of the four "must be the person's own" rules on its own
  it("a test on another person's book, and a question on another person's test, card or lesson, are refused", async () => {
    const mine = book(A, 3, 3);
    const theirs = book(B, 3, 3);
    expect((await server.from("book_tests").insert({ user_id: A, book_id: theirs.id })).error?.code).toBe("23503");
    const test = await started(dbA, mine.id);
    const theirTest = await started(dbB, theirs.id);
    psql(`delete from public.book_test_questions where test_id in ('${test}', '${theirTest}')`);
    const own = mine.lessons[0]!;
    const other = theirs.lessons[0]!;
    const row = { user_id: A, test_id: test, card_id: own.cards.free_recall!, lesson_id: own.id, position: 1 };
    for (const wrong of [{ test_id: theirTest }, { card_id: other.cards.free_recall! }, { lesson_id: other.id }]) {
      expect((await server.from("book_test_questions").insert({ ...row, ...wrong })).error?.code, JSON.stringify(wrong)).toBe("23503");
    }
    expect((await server.from("book_test_questions").insert(row)).error).toBeNull();
    // the other person's rows are counted by the deletion test below: leave them as they were found
    psql(`delete from public.book_tests where id = '${theirTest}'`);
  });
});

describe("how sure the person said they were (database file 20261203001600)", () => {
  const sureOf = (card: string) => psql(`select coalesce(string_agg(coalesce(confidence::text, '-'), ',' order by reviewed_at), '') from public.reviews where card_id = '${card}'`);
  const say = (testId: string, cardId: string, confidence: "sure" | "think_so" | "guessing" | null) => answers.saveTestAnswer(dbA, A, { testId, cardId, rating: 3, elapsedMs: 5, answeredText: "", confidence });
  const raw = (db: SupabaseClient<Database>, testId: string, cardId: string, confidence: string) =>
    db.rpc("answer_book_test", { p_test_id: testId, p_card_id: cardId, p_rating: 3, p_elapsed_ms: 1, p_answered_text: "", p_next_state: {}, p_confidence: confidence as "sure" });
  const apply = (sql: string | Buffer) => execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: sql, stdio: ["pipe", "pipe", "pipe"] });
  /** PostgREST reads the functions anew a moment after it is told to. */
  async function until(missing: boolean, testId: string, cardId: string) {
    psql("notify pgrst, 'reload schema'");
    for (let i = 0; i < 100; i++) {
      if (((await raw(anon, testId, cardId, "sure")).error?.code === "PGRST202") === missing) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("PostgREST never read the functions anew");
  }

  it("is saved with that one review, nothing when nothing was said; a second press changes nothing", async () => {
    const b = book(A, 5, 5);
    const test = await started(dbA, b.id);
    const [one, two, three] = asked(test) as [string, string, string];
    await say(test, one, "sure");
    await say(test, two, "guessing");
    await say(test, three, null);
    expect([one, two, three].map(sureOf)).toEqual(["sure", "guessing", "-"]);
    expect(await say(test, one, "guessing")).toMatchObject({ status: "already" });
    expect(sureOf(one)).toBe("sure");
  });

  it("with it too: not for another person, a connector session or a signed-out visitor, and no word of one's own", async () => {
    const b = book(A, 3, 3);
    const test = await started(dbA, b.id);
    const card = asked(test)[0]!;
    expect((await raw(dbB, test, card, "sure")).error?.message).toMatch(/test not found/);
    expect((await raw(connectorA, test, card, "sure")).error).toMatchObject({ code: "42501", message: expect.stringMatching(/not for connector sessions/) });
    expect((await raw(anon, test, card, "sure")).error?.code).toBe("42501");
    expect((await raw(dbA, test, card, "certain")).error?.code).toBe("22P02");
    expect(sureOf(card)).toBe("");
    expect(psql(`select count(*) from public.book_test_questions where test_id = '${test}' and rating is not null`)).toBe("0");
  });

  it("a database without the file: the answer is saved without it and the test goes on", async () => {
    const b = book(A, 3, 3);
    const test = await started(dbA, b.id);
    const [one, two] = asked(test) as [string, string];
    try {
      apply(readFileSync(FILE));
      apply("drop function public.answer_book_test(uuid, uuid, smallint, integer, text, jsonb, public.confidence_level)");
      await until(true, test, one);
      expect(await say(test, one, "sure")).toEqual({ status: "recorded", finished: false });
      expect(sureOf(one)).toBe("-");
    } finally {
      apply(readFileSync(SURE_FILE));
      await until(false, test, one);
    }
    expect(await say(test, two, "think_so")).toEqual({ status: "recorded", finished: false });
    expect(sureOf(two)).toBe("think_so");
  });
});

describe("deletion, and the file itself", () => {
  it("a deleted card takes its question; a test with nothing left to answer gives way to a new one", async () => {
    const b = book(A, 6, 6);
    const test = await started(dbA, b.id);
    const cards = asked(test);
    await answer(dbA, A, test, cards[0]!, 3);
    for (const c of cards.slice(1)) psql(`delete from public.lessons where id = (select lesson_id from public.cards where id = '${c}')`);
    expect(await store.loadBookTestState(dbA, A, b.id)).toMatchObject({ kind: "too_few" });
    for (let i = 0; i < 3; i++) reviewed(lesson(A, b.id).cards.free_recall!);
    const next = await started(dbA, b.id);
    expect(next).not.toBe(test);
    expect(psql(`select count(*) from public.book_tests where id = '${test}'`)).toBe("0");
  });

  it("applying the file again keeps the rows and the rules", () => {
    const counts = () => psql(`select (select count(*) from public.book_tests) || ':' || (select count(*) from public.book_test_questions)`);
    const rules = () =>
      psql(`select string_agg(x, ',' order by x) from (
        select tablename || '.' || policyname || ':' || permissive || ':' || cmd as x from pg_policies where tablename in ('book_tests','book_test_questions')
        union all select table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants where table_name in ('book_tests','book_test_questions') and grantee in ('anon','authenticated')
        union all select proname || ':' || prosecdef::text || ':' || has_function_privilege('anon', oid, 'execute')::text from pg_proc where proname like '%book_test%') t`);
    const before = [counts(), rules()];
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(FILE), stdio: ["pipe", "pipe", "pipe"] });
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(SURE_FILE), stdio: ["pipe", "pipe", "pipe"] });
    expect([counts(), rules()]).toEqual(before);
    expect(before[1]).toBe(
      "answer_book_test:false:false,answer_book_test:true:false,book_test_ideas:false:false,book_test_overview:false:false,book_test_questions.book_test_questions_no_connector:RESTRICTIVE:ALL,book_test_questions.book_test_questions_own_row:PERMISSIVE:SELECT,book_test_questions:authenticated:SELECT,book_tests.book_tests_no_connector:RESTRICTIVE:ALL,book_tests.book_tests_own_row:PERMISSIVE:SELECT,book_tests:authenticated:SELECT,start_book_test:true:false",
    );
  });

  it("a test goes with its book; a binned book keeps it; everything goes with the account, and only that account", async () => {
    const mine = book(A, 4, 4);
    const theirs = book(B, 4, 4);
    await started(dbA, mine.id);
    await started(dbB, theirs.id);
    psql(`update public.books set deleted_at = now() where id = '${mine.id}'`);
    expect(psql(`select count(*) from public.book_tests where book_id = '${mine.id}'`)).toBe("1");
    psql(`delete from public.books where id = '${mine.id}'`);
    expect(psql(`select count(*) from public.book_tests where book_id = '${mine.id}'`)).toBe("0");
    psql(`select public.purge_user_data('${A}'::uuid)`);
    expect(psql(`select (select count(*) from public.book_tests where user_id = '${A}') || ':' || (select count(*) from public.book_test_questions where user_id = '${A}') || ':' || (select count(*) from public.book_tests where user_id = '${B}')`)).toBe("0:0:1");
  });
});
