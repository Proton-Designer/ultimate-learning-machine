/**
 * The daily session's length (file 20261203001300) on a local throwaway database (scripts/test-promotions.sh).
 *
 * REAL: the database (the column default, start_session, get_session_queue) and the app's own session builder. No AI.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const WHO = { new: "aaaaaaaa-1300-0000-0000-00000000000a", behind: "bbbbbbbb-1300-0000-0000-00000000000b", kept: "cccccccc-1300-0000-0000-00000000000c", dueOnly: "dddddddd-1300-0000-0000-00000000000d" };

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
}
/** As that person: the tables fill user_id from the caller. */
function psqlAs(user: string, sql: string): string {
  return psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
}
type Session = typeof import("@/lib/self-mastery/session/build-session");
type Client = Parameters<Session["buildTodaysSession"]>[0];
const asPerson = (user: string) => new PostgrestClient(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, { sub: user, role: "authenticated" })}` } }) as unknown as Client;

let session: Session;

/** One book with `due` cards that are due and `fresh` cards never seen, one idea per card. */
function seed(user: string, due: number, fresh: number) {
  const of = (kind: string, n: string) => `md5('${user}:${kind}:' || ${n})::uuid`;
  const book = of("book", "1");
  psqlAs(user, `insert into public.books (id, user_id, title, status) values (${book}, '${user}', 'Book', 'ready');
    insert into public.book_sections (id, user_id, book_id, title) values (${of("section", "1")}, '${user}', ${book}, 'S');
    insert into public.source_chunks (id, user_id, book_id, section_id, text) values (${of("chunk", "1")}, '${user}', ${book}, ${of("section", "1")}, 't');
    insert into public.lessons (id, user_id, book_id, section_id, source_chunk_id, title, core_claim, mechanism, provenance_quote, rank)
      select ${of("lesson", "n")}, '${user}', ${book}, ${of("section", "1")}, ${of("chunk", "1")}, 'Idea ' || n, 'claim', 'why', 't', n from generate_series(1, ${due + fresh}) n;
    insert into public.cards (id, user_id, lesson_id, book_id, prompt_type, prompt, answer, sort_order)
      select ${of("card", "n")}, '${user}', ${of("lesson", "n")}, ${book}, 'free_recall', 'prompt ' || n, 'answer', n from generate_series(1, ${due + fresh}) n;
    insert into public.card_states (card_id, user_id, book_id, state, due_at, stability, difficulty, reps, last_review_at)
      select ${of("card", "n")}, '${user}', ${book},
        case when n <= ${due} then 'review' else 'new' end::public.fsrs_state,
        case when n <= ${due} then now() - interval '1 day' end,
        case when n <= ${due} then 5 end, case when n <= ${due} then 5 end,
        case when n <= ${due} then 1 else 0 end, case when n <= ${due} then now() - interval '6 days' end
      from generate_series(1, ${due + fresh}) n`);
}

async function build(user: string) {
  const built = await session.buildTodaysSession(asPerson(user), { userId: user, localDate: new Date().toISOString().slice(0, 10), timezone: "UTC", now: new Date() });
  const { warmUp, due, fresh, closer } = built.plan;
  const cards = [...warmUp, ...due, ...fresh, ...(closer ? [closer] : [])];
  return { minutes: built.settings.sessionTargetMinutes, due: cards.filter((c) => c.reason !== "new").length, fresh: cards.filter((c) => c.reason === "new").length, waiting: built.overflowDueCount };
}

const saved = (user: string) => psql(`select session_target_minutes from public.user_settings where user_id = '${user}'`);

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-promotions.sh").not.toBe("");
  session = await import("@/lib/self-mastery/session/build-session");
  psql(`insert into auth.users (id, aud, role, email) values ('${WHO.new}', 'authenticated', 'authenticated', 'd1@test.invalid'), ('${WHO.behind}', 'authenticated', 'authenticated', 'd2@test.invalid'), ('${WHO.kept}', 'authenticated', 'authenticated', 'd3@test.invalid'), ('${WHO.dueOnly}', 'authenticated', 'authenticated', 'd4@test.invalid')`);
  seed(WHO.new, 10, 40);
  seed(WHO.behind, 50, 10);
  seed(WHO.kept, 50, 10);
  seed(WHO.dueOnly, 50, 0);
});
afterAll(() => {
  if (CONTAINER) psql(Object.values(WHO).map((u) => `select public.purge_user_data('${u}'::uuid)`).join("; "));
});

describe("a 12-minute daily session, on the real queue", () => {
  it("a new person starts at 12 minutes: the due cards and the day's few new ones", async () => {
    expect(saved(WHO.new)).toBe(""); // no settings row yet: the session creates it
    expect(await build(WHO.new)).toEqual({ minutes: 12, due: 10, fresh: 5, waiting: 0 });
    expect(saved(WHO.new)).toBe("12");
  });

  it("with more due than 12 minutes hold (36 cards at 20 s each), 3 places are kept for new cards and the due cards that don't fit wait", async () => {
    expect(await build(WHO.behind)).toEqual({ minutes: 12, due: 33, fresh: 3, waiting: 17 });
  });

  it("with no new card waiting, due cards take every one of the 36 places", async () => {
    expect(await build(WHO.dueOnly)).toEqual({ minutes: 12, due: 36, fresh: 0, waiting: 14 });
  });

  it("a saved 8 stays 8, also after the file is applied again", async () => {
    psqlAs(WHO.kept, `insert into public.user_settings (user_id, session_target_minutes) values ('${WHO.kept}', 8)`);
    psql(readFileSync("supabase/migrations/20261203001300_session_default_12.sql", "utf8"));
    expect(saved(WHO.kept)).toBe("8");
    expect(await build(WHO.kept)).toEqual({ minutes: 8, due: 21, fresh: 3, waiting: 29 });
  });
});
