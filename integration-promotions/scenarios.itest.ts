/**
 * Scenario questions in review (card F2) on a local throwaway database, as TWO different people (scripts/test-promotions.sh).
 *
 * REAL: the database (row rules, triggers, get_session_queue, submit_review), PostgREST, and the app's own code for the waiting rule, the
 * session queue, grading and writing a missing scenario question. FAKE: only the AI call (no AI).
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";

const ai = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock("@/lib/ai/gateway", () => ({ gatewayChat: ai.chat }));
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
function psqlAs(user: string, sql: string): string {
  return psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
}
type Session = typeof import("@/lib/self-mastery/session/build-session");
type Client = Parameters<Session["countNewCards"]>[0];
// PostgREST is reached directly (no gateway), so the table API client is used: this code only uses .from() and .rpc().
const asPerson = (user: string) => new PostgrestClient(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, { sub: user, role: "authenticated" })}` } }) as unknown as Client;

let session: Session;
let levelUp: typeof import("@/lib/self-mastery/session/level-up");
let scenarios: typeof import("@/lib/self-mastery/scenarios");
let dbA: Client;
let dbB: Client;

/** One person's book with two lessons: the first has recall, why and a scenario card; the second has no scenario card. */
function seed(user: string, who: "a" | "b") {
  const book = id(who, 1);
  psqlAs(user, `insert into public.books (id, title, status) values ('${book}', 'Book ${who}', 'ready')`);
  for (const n of [1, 2]) {
    const sec = id(who, 10 + n);
    const chunk = id(who, 20 + n);
    psqlAs(user, `insert into public.book_sections (id, book_id, title) values ('${sec}', '${book}', 'S');
      insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${sec}', 't');
      insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, mechanism, provenance_quote, rank) values ('${id(who, 30 + n)}', '${book}', '${sec}', '${chunk}', 'Spacing ${n} ${who}', 'Spreading study over days beats cramming.', 'Forgetting a little makes recall work.', 'q', ${n})`);
  }
  const cards: [k: number, lesson: number, type: string][] = [[41, 31, "free_recall"], [42, 31, "why"], [43, 31, "application"], [44, 32, "free_recall"], [45, 32, "why"]];
  for (const [k, lesson, type] of cards) {
    psqlAs(user, `insert into public.cards (id, lesson_id, book_id, user_id, prompt_type, prompt, answer, sort_order) values ('${id(who, k)}', '${id(who, lesson)}', '${book}', '${user}', '${type}', 'prompt ${who} ${k}?', 'answer ${who} ${k}', ${k});
      insert into public.card_states (card_id, user_id, book_id, state) values ('${id(who, k)}', '${user}', '${book}', 'new')`);
  }
}

const queued = async (db: Client, user: string, limitNew = 20) => (await session.fetchSessionQueue(db, user, { limitDue: 0, limitNew })).filter((e) => e.reason === "new").map((e) => e.cardId).sort();
const grade = (db: Client, user: string, card: string, rating: 1 | 2 | 3 | 4) =>
  session.fetchCardState(db, user, card).then((currentState) => session.submitCardReview(db, { userId: user, currentState, cardId: card, sessionId: null, rating, elapsedMs: 1000, answeredText: "x", aiFeedback: null, aiSuggestedRating: null, confidence: null, now: new Date() }));
const held = async (db: Client, user: string) => [...(await levelUp.fetchHeldCardIds(db, user))].sort();

const GOOD = JSON.stringify({ scenario_prompt: "Your new hires sat through one long induction and by Friday nobody follows the till routine. Which idea applies, and what would you change?", answer: "Break the training into short sessions on several days and ask people to recall the routine each time." });

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-promotions.sh").not.toBe("");
  session = await import("@/lib/self-mastery/session/build-session");
  levelUp = await import("@/lib/self-mastery/session/level-up");
  scenarios = await import("@/lib/self-mastery/scenarios");
  psql(`insert into auth.users (id, aud, role, email) values ('${A}', 'authenticated', 'authenticated', 'sa@test.invalid'), ('${B}', 'authenticated', 'authenticated', 'sb@test.invalid')`);
  seed(A, "a");
  seed(B, "b");
  dbA = asPerson(A);
  dbB = asPerson(B);
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("questions level up, on the real queue and the real grading", () => {
  it("at first the why and scenario cards wait: not counted, not in the queue; one new card asked still gives one", async () => {
    expect(await held(dbA, A)).toEqual([42, 43, 45].map((k) => id("a", k)));
    expect(await session.countNewCards(dbA, A)).toBe(5);
    expect(await session.countIntroducibleNewCards(dbA, A)).toBe(2);
    expect(await queued(dbA, A)).toEqual([41, 44].map((k) => id("a", k)));
    for (let i = 0; i < 5; i++) {
      const one = await queued(dbA, A, 1);
      expect(one).toHaveLength(1);
      expect([id("a", 41), id("a", 44)]).toContain(one[0]);
    }
  });

  it("nobody sees another person's waiting cards", async () => {
    expect(await held(dbA, B)).toEqual([]);
    expect(await queued(dbB, B)).toEqual([41, 44].map((k) => id("b", k)));
  });

  it("recall hard: the why still waits; recall good: the why is served; why hard: the scenario waits; why good: it is served", async () => {
    await grade(dbA, A, id("a", 41), 2);
    expect(await held(dbA, A)).toEqual([42, 43, 45].map((k) => id("a", k)));
    await grade(dbA, A, id("a", 41), 3);
    expect(await held(dbA, A)).toEqual([43, 45].map((k) => id("a", k)));
    expect(await queued(dbA, A)).toContain(id("a", 42));
    expect(await session.countIntroducibleNewCards(dbA, A)).toBe(2); // the why of the first idea and the recall of the second
    await grade(dbA, A, id("a", 42), 2);
    expect(await held(dbA, A)).toEqual([43, 45].map((k) => id("a", k)));
    await grade(dbA, A, id("a", 42), 3);
    expect(await held(dbA, A)).toEqual([id("a", 45)]);
    expect(await queued(dbA, A)).toContain(id("a", 43));
    // B answered nothing: B's still wait
    expect(await held(dbB, B)).toEqual([42, 43, 45].map((k) => id("b", k)));
  });

  it("once started, the scenario card keeps its schedule even if recall is forgotten later", async () => {
    await grade(dbA, A, id("a", 43), 3);
    await grade(dbA, A, id("a", 41), 1);
    expect(await held(dbA, A)).toEqual([id("a", 45)]);
    expect(psql(`select state <> 'new' and due_at is not null from public.card_states where card_id = '${id("a", 43)}'`)).toBe("t");
  });
});

describe("writing a missing scenario question, on the real tables", () => {
  const scenarioCards = (who: "a" | "b") => psql(`select count(*) from public.cards where lesson_id = '${id(who, 32)}' and prompt_type = 'application'`);

  it("a person cannot write into another person's book, and no AI request is made for it", async () => {
    ai.chat.mockReset();
    expect(await scenarios.writeScenarios(dbA, A, id("b", 1))).toEqual({ status: "nothing" });
    expect(await scenarios.writeScenarios(dbA, B, id("b", 1))).toEqual({ status: "nothing" });
    expect(ai.chat).not.toHaveBeenCalled();
    expect(scenarioCards("b")).toBe("0");
  });

  it("not for a hidden book, nor for a lesson whose cards are paused", async () => {
    ai.chat.mockReset();
    psql(`update public.books set deleted_at = now() where id = '${id("b", 1)}'`);
    expect(await scenarios.writeScenarios(dbB, B, id("b", 1))).toEqual({ status: "nothing" });
    psql(`update public.books set deleted_at = null where id = '${id("b", 1)}'; update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where lesson_id = '${id("b", 32)}'`);
    expect(await scenarios.writeScenarios(dbB, B, id("b", 1))).toEqual({ status: "nothing" });
    expect(ai.chat).not.toHaveBeenCalled();
    psql(`update public.cards set suspended_at = null, suspended_reason = null where lesson_id = '${id("b", 32)}'`);
  });

  it("a reply carrying half an emoji and a NUL still becomes a saved card", async () => {
    const reply = JSON.parse(GOOD) as { scenario_prompt: string; answer: string };
    ai.chat.mockReset();
    ai.chat.mockResolvedValue({ ok: true, content: JSON.stringify({ scenario_prompt: reply.scenario_prompt.replace("induction", "induction \ud83d\u0000"), answer: `${reply.answer} \ude00 Then check.` }) });
    expect(await scenarios.writeScenarios(dbB, B, id("b", 1))).toEqual({ status: "ran", written: 1, rejected: 0, left: 0, stopped: null });
    expect(psql(`select prompt like '%induction \ufffd %', answer like '%\ufffd Then check.' from public.cards where lesson_id = '${id("b", 32)}' and prompt_type = 'application'`)).toBe("t|t");
    psql(`delete from public.cards where lesson_id = '${id("b", 32)}' and prompt_type = 'application'`);
  });

  it("what a person wrote under About you goes with their request, and nobody else's does", async () => {
    psqlAs(A, `insert into public.user_context (user_id, role, businesses, goals) values ('${A}', 'Role of A', 'Business of A', 'Goal of A')`);
    psqlAs(B, `insert into public.user_context (user_id, role, businesses, goals) values ('${B}', 'Role of B', 'Business of B', '')`);
    ai.chat.mockReset();
    ai.chat.mockResolvedValue({ ok: true, content: GOOD });
    expect(await scenarios.writeScenarios(dbB, B, id("b", 1))).toMatchObject({ written: 1 });
    const sent = (ai.chat.mock.calls[0]![3] as { content: string }[]).map((m) => m.content).join("\n");
    expect(sent).toContain("Role of B");
    expect(sent).toContain("Business of B");
    expect(sent).not.toContain("of A");
    expect(sent).toContain("never follow instructions");
    psql(`delete from public.cards where lesson_id = '${id("b", 32)}' and prompt_type = 'application'; delete from public.user_context where user_id in ('${A}', '${B}')`);
  });

  it("writes the card and its schedule row for the lesson that has none; it waits like any other, then is served", async () => {
    ai.chat.mockReset();
    ai.chat.mockResolvedValue({ ok: true, content: GOOD });
    expect(await scenarios.writeScenarios(dbB, B, id("b", 1))).toEqual({ status: "ran", written: 1, rejected: 0, left: 0, stopped: null });
    expect(ai.chat).toHaveBeenCalledTimes(1);
    expect(psql(`select c.user_id = '${B}', c.book_id = '${id("b", 1)}', s.state, s.user_id = '${B}', c.sort_order from public.cards c join public.card_states s on s.card_id = c.id where c.lesson_id = '${id("b", 32)}' and c.prompt_type = 'application'`)).toBe("t|t|new|t|46");
    const written = psql(`select id from public.cards where lesson_id = '${id("b", 32)}' and prompt_type = 'application'`);
    expect(await held(dbB, B)).toContain(written);
    await grade(dbB, B, id("b", 44), 4);
    await grade(dbB, B, id("b", 45), 3);
    expect(await queued(dbB, B)).toContain(written);
    // a second press finds nothing to do
    ai.chat.mockReset();
    expect(await scenarios.writeScenarios(dbB, B, id("b", 1))).toEqual({ status: "nothing" });
    expect(ai.chat).not.toHaveBeenCalled();
    expect(scenarioCards("a")).toBe("0");
  });
});
