/**
 * Connector sessions cannot write the study tables directly (card 14c1c), on a LOCAL throwaway database (scripts/test-connector-login.sh), as two people.
 *
 * REAL: the database with every migration file (this card's is `20261202000600_connector_session_guard_study.sql`) and the app's own `mintSessionJwt`
 * (the claims of the real minted token are what the connector's statements run under: `set local role authenticated` + those claims, like PostgREST does).
 * A person's OWN browser session is the same without the `ulm_connector` claim. The seed (both people, one row in every study table) is written as the
 * person, so it also proves the person's own session can still write every one of these tables.
 *
 * For every table the same statement is used twice, in this order: first as the CONNECTOR (an insert must fail with a row-level-security error and
 * change nothing; an update or delete must reach no row), then as the person (it works). So a refusal can only come from the new policy.
 * The three things the planned write tools need stay open (insert into lesson_promotions, lesson_verdicts, self_explanations) and are tested working,
 * including the two triggers a verdict fires (they update lesson_promotions and cards, which is allowed only when made by a trigger).
 */
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const CONTAINER = process.env.ULM_CN_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_CN_REST_PORT ?? 0);
const SECRET = process.env.ULM_CN_JWT_SECRET ?? "";
const A = "aaaaaaaa-8888-0000-0000-0000000000a1";
const B = "bbbbbbbb-8888-0000-0000-0000000000b1";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
const count = (sql: string) => Number(psql(sql));
const claimsSql = (claims: Record<string, unknown>) => {
  const json = JSON.stringify(claims).replace(/'/g, "''");
  const sub = String(claims.sub ?? "");
  return `select set_config('request.jwt.claims', '${json}', true), set_config('request.jwt.claim.sub', '${sub}', true)`;
};
/** SQL run the way PostgREST runs a request: role authenticated, the given token claims (row rules apply). */
function runAs(claims: Record<string, unknown>, sql: string): string {
  return psql(`begin; set local role authenticated; ${claimsSql(claims)}; ${sql}; commit;`);
}
/** The same, returning the error text instead of throwing (or "" when it worked). */
function tryAs(claims: Record<string, unknown>, sql: string): string {
  try {
    runAs(claims, sql);
    return "";
  } catch (e) {
    return String((e as { stderr?: Buffer | string }).stderr ?? e);
  }
}
/** Rows an update or delete statement reached (the statement is written without `returning`; it is wrapped here). */
function reached(claims: Record<string, unknown>, statement: string): number {
  const out = runAs(claims, `with x as (${statement} returning 1) select 'reached=' || count(*) from x`);
  return Number(/reached=(\d+)/.exec(out)?.[1] ?? NaN);
}

let connector: Record<string, unknown>; // the claims of the app's own minted session for A
let person: Record<string, unknown>; // A's own browser session
let personB: Record<string, unknown>;

const id = (who: "a" | "b", k: number) => `${k.toString(16).padStart(8, "0")}-8888-4000-8000-0000000000${who}1`;
// ids of one person's rows
const ids = (who: "a" | "b") => ({
  b1: id(who, 1), b2: id(who, 2), sec: id(who, 3), chunk: id(who, 4), l1: id(who, 5), c1: id(who, 6), promo: id(who, 7), l2: id(who, 8), c2: id(who, 9), c3: id(who, 10),
  newBook: id(who, 20), newSec: id(who, 21), newChunk: id(who, 22), newLesson: id(who, 23), newCard: id(who, 24), newSession: id(who, 25), newReview: id(who, 26), newHighlight: id(who, 27), newReaderSession: id(who, 28),
});
type Ids = ReturnType<typeof ids>;

function seed(user: string, who: "a" | "b") {
  const x = ids(who);
  runAs({ sub: user, role: "authenticated" }, `
insert into public.books (id, title, status, file_path) values ('${x.b1}', 'Book one', 'ready', '${user}/${x.b1}.pdf');
insert into public.books (id, title, status) values ('${x.b2}', 'Half-finished upload', 'uploading');
insert into public.book_sections (id, book_id, title) values ('${x.sec}', '${x.b1}', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('${x.chunk}', '${x.b1}', '${x.sec}', 'chunk text');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote, mechanism) values ('${x.l1}', '${x.b1}', '${x.sec}', '${x.chunk}', 'L1', 'q', 'm');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote, mechanism) values ('${x.l2}', '${x.b1}', '${x.sec}', '${x.chunk}', 'L2', 'q', 'm');
insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${x.c1}', '${x.l1}', '${x.b1}', 'free_recall', 'Q1?', 'A');
insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${x.c2}', '${x.l2}', '${x.b1}', 'free_recall', 'Q2?', 'A');
insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${x.c3}', '${x.l1}', '${x.b1}', 'free_recall', 'Q3?', 'A');
insert into public.card_states (card_id) values ('${x.c1}');
insert into public.card_states (card_id) values ('${x.c2}');
do $$
declare s public.study_sessions; st jsonb;
begin
  s := public.start_session(current_date);
  st := jsonb_build_object('reps', 1, 'stability', 2.5, 'difficulty', 5, 'due_at', now() + interval '1 hour', 'state', 'learning', 'learning_steps', 1);
  perform public.submit_review('${x.c1}', s.id, 3::smallint, 1200, null, null, null, st);
end $$;
insert into public.lesson_promotions (id, lesson_id, accepted_text) values ('${x.promo}', '${x.l1}', 'Do it');
insert into public.lesson_verdicts (promotion_id, verdict) values ('${x.promo}', 'adopted');
insert into public.self_explanations (user_id, lesson_id, prompt) values (auth.uid(), '${x.l1}', 'explain it');
select public.reader_save_position('${x.b1}', 120, null, now());
insert into public.reader_highlights (book_id, start_word, end_word, text) values ('${x.b1}', 1, 5, 'seeded highlight');
insert into public.reader_sessions (book_id, local_date, started_at, ended_at, words_read, mode) values ('${x.b1}', current_date, now() - interval '5 minutes', now(), 100, 'rsvp');
insert into public.ingestion_jobs (book_id) values ('${x.b2}')`);
  psql(`insert into public.pending_storage_deletions (storage_path, user_id) values ('${user}/gone-${who}.epub', '${user}')`);
}

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-connector-login.sh").not.toBe("");
  Object.assign(process.env, { SUPABASE_LEGACY_JWT_SECRET: SECRET, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${PORT}`, NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-only-public-key" });
  const { mintSessionJwt } = await import("@/lib/mcp/session");
  psql(`insert into auth.users (id, aud, role, email) values ('${A}', 'authenticated', 'authenticated', 'gsa@test.invalid'), ('${B}', 'authenticated', 'authenticated', 'gsb@test.invalid')`);
  const claimsOf = async (user: string) => JSON.parse(Buffer.from((await mintSessionJwt(user)).split(".")[1], "base64url").toString("utf8")) as Record<string, unknown>;
  connector = await claimsOf(A);
  expect(connector.ulm_connector, "the app's own session carries the marker").toBe(true);
  person = { sub: A, role: "authenticated" };
  personB = { sub: B, role: "authenticated" };
  seed(A, "a");
  seed(B, "b");
});
afterAll(() => {
  if (!CONTAINER) return;
  // the verdict log refuses a plain delete: people with a verdict leave through the account purge (what account deletion does)
  psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid); delete from public.pending_storage_deletions where user_id in ('${A}', '${B}'); delete from auth.users where id in ('${A}', '${B}')`);
});

// ---- the catalog -----------------------------------------------------------------------------------------------------------------------------------
// writes a signed-in session may do under the first file's permissive rules, that a connector session may STILL do (everything else is refused)
const OPEN = new Set(["lesson_promotions:INSERT", "lesson_verdicts:INSERT", "self_explanations:INSERT"]);
describe("the database: every write a signed-in session may do is refused to a connector, except the three that are listed", () => {
  const rows = (q: string) => psql(q).split("\n").filter(Boolean);
  it("closed world: each (table, command) with a permissive rule for signed-in sessions has a restrictive rule for that command, or is on the open list", () => {
    const wanted = rows(`
      select distinct p.tablename || ':' || c.cmd
      from pg_policies p
      join (values ('INSERT'), ('UPDATE'), ('DELETE')) as c(cmd) on p.cmd = c.cmd or p.cmd = 'ALL'
      where p.schemaname = 'public' and p.permissive = 'PERMISSIVE' and 'authenticated' = any (p.roles)
        and not (coalesce(p.qual, 'false') = 'false' and coalesce(p.with_check, 'false') = 'false') -- a deny rule (using false) lets nothing through
      order by 1`);
    const have = new Set(rows(`select tablename || ':' || cmd from pg_policies where schemaname = 'public' and permissive = 'RESTRICTIVE' and 'authenticated' = any (roles)`));
    const missing = wanted.filter((w) => !have.has(w) && !OPEN.has(w));
    expect(missing, "writes a connector session can still do and that are not on the open list").toEqual([]);
    // the open ones really are open (no restrictive rule for them)
    for (const o of OPEN) expect(have.has(o), `${o} must stay open`).toBe(false);
  });
  it("no restrictive rule covers every command or select on the study tables (reading stays open)", () => {
    const tables = "'books','book_sections','source_chunks','sources','lessons','cards','card_states','study_sessions','user_stats','reader_highlights','reader_positions','reader_sessions','lesson_promotions','lesson_verdicts','self_explanations','reviews','ingestion_jobs'";
    expect(count(`select count(*) from pg_policies where schemaname = 'public' and permissive = 'RESTRICTIVE' and tablename in (${tables}) and cmd in ('SELECT', 'ALL')`)).toBe(0);
  });
  it("only the update rules of cards and lesson_promotions let a trigger's update through (pg_trigger_depth); no other new rule mentions it", () => {
    const withDepth = rows(`select tablename || ':' || cmd from pg_policies where schemaname = 'public' and permissive = 'RESTRICTIVE' and (coalesce(qual, '') || coalesce(with_check, '')) like '%pg_trigger_depth%' order by 1`);
    expect(withDepth).toEqual(["cards:UPDATE", "lesson_promotions:UPDATE"]);
  });
});

describe("pending_storage_deletions: refused to every signed-in session by the first file's own deny rule (so no rule is added for it here)", () => {
  it("the connector and the person's own session are both refused; the server's key is not", () => {
    const stmt = `insert into public.pending_storage_deletions (storage_path, user_id) values ('${A}/x-deny.epub', '${A}')`;
    expect(tryAs(connector, stmt)).toMatch(/row-level security/i);
    expect(tryAs(person, stmt)).toMatch(/row-level security/i);
    expect(psql(`begin; set local role service_role; ${stmt}; commit`)).toContain("COMMIT");
    psql(`delete from public.pending_storage_deletions where storage_path = '${A}/x-deny.epub'`);
  });
});

// ---- table by table ---------------------------------------------------------------------------------------------------------------------------------
type Case = {
  table: string;
  /** superuser statement run before the insert test so the slot is free (a one-per-person row, a unique key) */
  clear?: (x: Ids, user: string) => string;
  insert?: (x: Ids, user: string) => string;
  insertCheck?: (x: Ids) => string; // number of rows the insert would have made (before it: 0)
  update?: (x: Ids, user: string) => string; // a statement without `returning`
  changed?: (x: Ids, user: string) => string; // number of rows showing the change (before: 0)
  del?: (x: Ids, user: string) => string;
  alive?: (x: Ids, user: string) => string; // the row the delete aims at: 1 before and after a refused delete
};
const CASES: Case[] = [
  {
    table: "books",
    insert: (x) => `insert into public.books (id, title, status) values ('${x.newBook}', 'evil', 'ready')`,
    insertCheck: (x) => `select count(*) from public.books where id = '${x.newBook}'`,
    update: (x) => `update public.books set title = 'hacked', status = 'failed' where id = '${x.b1}'`,
    changed: (x) => `select count(*) from public.books where id = '${x.b1}' and title = 'hacked'`,
    del: (x) => `delete from public.books where id = '${x.b2}'`,
    alive: (x) => `select count(*) from public.books where id = '${x.b2}'`,
  },
  {
    table: "book_sections",
    insert: (x) => `insert into public.book_sections (id, book_id, title) values ('${x.newSec}', '${x.b1}', 'evil')`,
    insertCheck: (x) => `select count(*) from public.book_sections where id = '${x.newSec}'`,
    update: (x) => `update public.book_sections set title = 'hacked' where id = '${x.sec}'`,
    changed: (x) => `select count(*) from public.book_sections where id = '${x.sec}' and title = 'hacked'`,
    del: (x) => `delete from public.book_sections where id = '${x.sec}'`,
    alive: (x) => `select count(*) from public.book_sections where id = '${x.sec}'`,
  },
  {
    table: "source_chunks",
    insert: (x) => `insert into public.source_chunks (id, book_id, section_id, text) values ('${x.newChunk}', '${x.b1}', '${x.sec}', 'evil')`,
    insertCheck: (x) => `select count(*) from public.source_chunks where id = '${x.newChunk}'`,
    update: (x) => `update public.source_chunks set text = 'hacked' where id = '${x.chunk}'`,
    changed: (x) => `select count(*) from public.source_chunks where id = '${x.chunk}' and text = 'hacked'`,
    del: (x) => `delete from public.source_chunks where id = '${x.chunk}'`,
    alive: (x) => `select count(*) from public.source_chunks where id = '${x.chunk}'`,
  },
  {
    table: "sources",
    clear: (x) => `delete from public.sources where book_id = '${x.b2}'`,
    insert: (x, u) => `insert into public.sources (user_id, kind, book_id) values ('${u}', 'book', '${x.b2}')`,
    insertCheck: (x) => `select count(*) from public.sources where book_id = '${x.b2}'`,
    update: (x) => `update public.sources set kind = 'book' where book_id = '${x.b2}'`, // the only allowed kind: the statement still must not REACH the row
    changed: () => `select 0`,
    del: (x) => `delete from public.sources where book_id = '${x.b2}'`,
    alive: (x) => `select count(*) from public.sources where book_id = '${x.b2}'`,
  },
  {
    table: "lessons",
    insert: (x) => `insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote, mechanism) values ('${x.newLesson}', '${x.b1}', '${x.sec}', '${x.chunk}', 'evil', 'q', 'm')`,
    insertCheck: (x) => `select count(*) from public.lessons where id = '${x.newLesson}'`,
    update: (x) => `update public.lessons set title = 'hacked' where id = '${x.l2}'`,
    changed: (x) => `select count(*) from public.lessons where id = '${x.l2}' and title = 'hacked'`,
    del: (x) => `delete from public.lessons where id = '${x.l2}'`,
    alive: (x) => `select count(*) from public.lessons where id = '${x.l2}'`,
  },
  {
    table: "cards",
    insert: (x) => `insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${x.newCard}', '${x.l1}', '${x.b1}', 'free_recall', 'evil?', 'x')`,
    insertCheck: (x) => `select count(*) from public.cards where id = '${x.newCard}'`,
    update: (x) => `update public.cards set prompt = 'hacked' where id = '${x.c3}'`,
    changed: (x) => `select count(*) from public.cards where id = '${x.c3}' and prompt = 'hacked'`,
    del: (x) => `delete from public.cards where id = '${x.c3}'`,
    alive: (x) => `select count(*) from public.cards where id = '${x.c3}'`,
  },
  {
    table: "card_states",
    insert: (x) => `insert into public.card_states (card_id) values ('${x.c3}')`,
    insertCheck: (x) => `select count(*) from public.card_states where card_id = '${x.c3}'`,
    update: (x) => `update public.card_states set stability = 99, due_at = now() + interval '5 years' where card_id = '${x.c1}'`,
    changed: (x) => `select count(*) from public.card_states where card_id = '${x.c1}' and stability = 99`,
    del: (x) => `delete from public.card_states where card_id = '${x.c1}'`,
    alive: (x) => `select count(*) from public.card_states where card_id = '${x.c1}'`,
  },
  {
    table: "study_sessions",
    insert: (x) => `insert into public.study_sessions (id, local_date) values ('${x.newSession}', '2020-01-01')`,
    insertCheck: (x) => `select count(*) from public.study_sessions where id = '${x.newSession}'`,
    update: (_x, u) => `update public.study_sessions set cards_reviewed = 4242 where user_id = '${u}'`,
    changed: (_x, u) => `select count(*) from public.study_sessions where user_id = '${u}' and cards_reviewed = 4242`,
    del: (_x, u) => `delete from public.study_sessions where user_id = '${u}'`,
    alive: (_x, u) => `select count(*) from public.study_sessions where user_id = '${u}'`,
  },
  {
    table: "user_stats",
    clear: (_x, u) => `delete from public.user_stats where user_id = '${u}'`,
    insert: () => `insert into public.user_stats (user_id) values (auth.uid())`,
    insertCheck: (_x) => `select count(*) from public.user_stats where user_id in ('${A}')`,
    update: (_x, u) => `update public.user_stats set current_streak = 4242 where user_id = '${u}'`,
    changed: (_x, u) => `select count(*) from public.user_stats where user_id = '${u}' and current_streak = 4242`,
    del: (_x, u) => `delete from public.user_stats where user_id = '${u}'`,
    alive: (_x, u) => `select count(*) from public.user_stats where user_id = '${u}'`,
  },
  {
    table: "reader_highlights",
    insert: (x) => `insert into public.reader_highlights (id, book_id, start_word, end_word, text) values ('${x.newHighlight}', '${x.b1}', 7, 9, 'evil')`,
    insertCheck: (x) => `select count(*) from public.reader_highlights where id = '${x.newHighlight}'`,
    update: (_x, u) => `update public.reader_highlights set note = 'hacked' where user_id = '${u}'`,
    changed: (_x, u) => `select count(*) from public.reader_highlights where user_id = '${u}' and note = 'hacked'`,
    del: (_x, u) => `delete from public.reader_highlights where user_id = '${u}'`,
    alive: (_x, u) => `select count(*) from public.reader_highlights where user_id = '${u}'`,
  },
  {
    table: "reader_positions",
    clear: (_x, u) => `delete from public.reader_positions where user_id = '${u}'`,
    insert: (x) => `insert into public.reader_positions (book_id, word_index, client_updated_at) values ('${x.b1}', 3, now())`,
    insertCheck: (_x) => `select count(*) from public.reader_positions where user_id = '${A}'`,
    update: (_x, u) => `update public.reader_positions set word_index = 4242 where user_id = '${u}'`,
    changed: (_x, u) => `select count(*) from public.reader_positions where user_id = '${u}' and word_index = 4242`,
    del: (_x, u) => `delete from public.reader_positions where user_id = '${u}'`,
    alive: (_x, u) => `select count(*) from public.reader_positions where user_id = '${u}'`,
  },
  {
    table: "reader_sessions",
    insert: (x) => `insert into public.reader_sessions (id, book_id, local_date, started_at, ended_at, words_read, mode) values ('${x.newReaderSession}', '${x.b1}', current_date, now() - interval '1 minute', now(), 5, 'page')`,
    insertCheck: (x) => `select count(*) from public.reader_sessions where id = '${x.newReaderSession}'`,
    update: (_x, u) => `update public.reader_sessions set words_read = 4242 where user_id = '${u}'`,
    changed: (_x, u) => `select count(*) from public.reader_sessions where user_id = '${u}' and words_read = 4242`,
    del: (_x, u) => `delete from public.reader_sessions where user_id = '${u}'`,
    alive: (_x, u) => `select count(*) from public.reader_sessions where user_id = '${u}'`,
  },
  {
    table: "reviews",
    // a copy of the seeded review under a new id (a rating the person did not give)
    insert: (x, u) => `insert into public.reviews select (jsonb_populate_record(null::public.reviews, to_jsonb(r) || jsonb_build_object('id', '${x.newReview}'))).* from public.reviews r where r.user_id = '${u}' limit 1`,
    insertCheck: (x) => `select count(*) from public.reviews where id = '${x.newReview}'`,
  },
  {
    table: "ingestion_jobs",
    clear: (x) => `delete from public.ingestion_jobs where book_id = '${x.b2}'`,
    insert: (x) => `insert into public.ingestion_jobs (book_id) values ('${x.b2}')`,
    insertCheck: (x) => `select count(*) from public.ingestion_jobs where book_id = '${x.b2}'`,
  },
];

describe("a connector session (the app's own minted one) cannot write the study tables; the person's own session still can", () => {
  const RLS = /row-level security|violates row-level/i;
  it.each(CASES)("$table", (c) => {
    const x = ids("a");
    // one person's row of the other person (B) must not be reached either way: count B's rows before
    const xb = ids("b");
    if (c.clear) psql(c.clear(x, A));
    // INSERT: refused for the connector, nothing is made; then the person's own session does the same statement
    if (c.insert && c.insertCheck) {
      const before = count(c.insertCheck(x));
      const err = tryAs(connector, c.insert(x, A));
      expect(err, `${c.table}: the connector's insert is refused by a row rule`).toMatch(RLS);
      expect(count(c.insertCheck(x)), `${c.table}: nothing was added`).toBe(before);
      expect(tryAs(person, c.insert(x, A)), `${c.table}: the person's own insert works`).toBe("");
      expect(count(c.insertCheck(x)), `${c.table}: the person's insert added the row`).toBe(before + 1);
    }
    // UPDATE and DELETE: reach no row for the connector (own person and the other person), change nothing; then the person's own session reaches the row
    if (c.update && c.changed) {
      expect(reached(connector, c.update(x, A)), `${c.table}: the connector's update reaches no row`).toBe(0);
      expect(reached(connector, c.update(xb, B)), `${c.table}: nor the other person's`).toBe(0);
      expect(count(c.changed(x, A)), `${c.table}: nothing changed`).toBe(0);
      expect(count(c.changed(xb, B)), `${c.table}: nothing changed for the other person`).toBe(0);
    }
    if (c.del && c.alive) {
      const before = count(c.alive(x, A));
      expect(before, `${c.table}: the row to delete exists`).toBeGreaterThan(0);
      expect(reached(connector, c.del(x, A)), `${c.table}: the connector's delete reaches no row`).toBe(0);
      expect(count(c.alive(x, A)), `${c.table}: still there`).toBe(before);
    }
  });

  it.each(CASES.filter((c) => c.update && c.changed))("$table: the person's own session can still update it, the server's key too", (c) => {
    const x = ids("a");
    expect(reached(person, c.update!(x, A)), `${c.table}: the person's update reaches the row`).toBeGreaterThan(0);
    if (c.table !== "sources") expect(count(c.changed!(x, A)), `${c.table}: and it changed`).toBeGreaterThan(0);
    // the other person cannot reach it (the table's own row rule is still there)
    expect(reached(personB, c.update!(x, A)), `${c.table}: the other person's session does not reach A's row`).toBe(0);
    // the server's key (role service_role) reaches it too
    expect(Number(/reached=(\d+)/.exec(psql(`begin; set local role service_role; with x as (${c.update!(x, A)} returning 1) select 'reached=' || count(*) from x; commit`))?.[1])).toBeGreaterThan(0);
  });

  it("the person's own session can still delete (a book without study history is removed; a study session too); the other person cannot", () => {
    const x = ids("a");
    expect(reached(personB, `delete from public.books where id = '${x.b2}'`), "another person").toBe(0);
    expect(reached(person, `delete from public.books where id = '${x.b2}'`), "the person's own").toBe(1);
    expect(count(`select count(*) from public.books where id = '${x.b2}'`)).toBe(0);
  });
});

// ---- the three open writes and their triggers ------------------------------------------------------------------------------------------------------
describe("what the planned write tools need still works for a connector session", () => {
  const x = ids("a");
  it("insert a lesson promotion, then a verdict on it: the two triggers (retire the promotion, suspend the lesson's cards) run and their updates go through", () => {
    // lesson L2 has card C2, not suspended, no promotion
    expect(count(`select count(*) from public.cards where id = '${x.c2}' and suspended_at is null`), "before: the card is active").toBe(1);
    const promo = id("a", 40);
    expect(tryAs(connector, `insert into public.lesson_promotions (id, lesson_id, accepted_text) values ('${promo}', '${x.l2}', 'Do it daily')`), "insert a promotion").toBe("");
    expect(count(`select count(*) from public.lesson_promotions where id = '${promo}' and user_id = '${A}'`), "it is the person's row").toBe(1);
    expect(tryAs(connector, `insert into public.lesson_verdicts (promotion_id, verdict) values ('${promo}', 'adopted')`), "insert a terminal verdict").toBe("");
    expect(count(`select count(*) from public.lesson_promotions where id = '${promo}' and retired_at is not null`), "the trigger retired the promotion").toBe(1);
    expect(count(`select count(*) from public.cards where id = '${x.c2}' and suspended_at is not null`), "the trigger suspended the lesson's card").toBe(1);
  });
  it("insert a self-explanation", () => {
    expect(tryAs(connector, `insert into public.self_explanations (user_id, lesson_id, prompt) values (auth.uid(), '${x.l1}', 'explain it, connector')`)).toBe("");
    expect(count(`select count(*) from public.self_explanations where user_id = '${A}' and prompt = 'explain it, connector'`)).toBe(1);
  });
  it("but the same tables still cannot be changed or deleted directly: the promotion, the verdict, the reflection, and a card (depth 0 is not a trigger)", () => {
    const promo = id("a", 40);
    expect(reached(connector, `update public.lesson_promotions set retired_at = null, accepted_text = 'hacked' where id = '${promo}'`), "un-retire a promotion").toBe(0);
    expect(reached(connector, `delete from public.lesson_promotions where id = '${promo}'`), "delete a promotion").toBe(0);
    expect(reached(connector, `update public.cards set suspended_at = null, suspended_reason = null where id = '${x.c2}'`), "un-suspend a card").toBe(0);
    expect(reached(connector, `update public.lesson_verdicts set verdict = 'abandoned' where promotion_id = '${promo}'`), "change a verdict").toBe(0);
    expect(reached(connector, `delete from public.lesson_verdicts where promotion_id = '${promo}'`), "delete a verdict").toBe(0);
    expect(reached(connector, `update public.self_explanations set response = 'hacked' where user_id = '${A}'`), "change a reflection").toBe(0);
    expect(reached(connector, `delete from public.self_explanations where user_id = '${A}'`), "delete a reflection").toBe(0);
    expect(count(`select count(*) from public.cards where id = '${x.c2}' and suspended_at is not null`)).toBe(1);
    expect(count(`select count(*) from public.self_explanations where user_id = '${A}'`)).toBeGreaterThan(1);
  });
  it("the connector cannot put a verdict or a promotion on ANOTHER person's rows", () => {
    const xb = ids("b");
    expect(tryAs(connector, `insert into public.lesson_promotions (lesson_id, accepted_text) values ('${xb.l2}', 'sneaky')`), "a promotion for B's lesson").not.toBe("");
    expect(count(`select count(*) from public.lesson_promotions where lesson_id = '${xb.l2}'`)).toBe(0);
  });
});

describe("what counts as a connector session", () => {
  it("the claim as the text 'true' counts too", () => {
    const x = ids("a");
    expect(tryAs({ sub: A, role: "authenticated", ulm_connector: "true" }, `insert into public.study_sessions (id, local_date) values ('${id("a", 50)}', '2020-02-02')`)).toMatch(/row-level security/i);
    expect(reached({ sub: A, role: "authenticated", ulm_connector: "true" }, `update public.books set title = 'x' where id = '${x.b1}'`)).toBe(0);
  });
  it("a session whose claim is false is a person's own session (allowed)", () => {
    expect(tryAs({ sub: A, role: "authenticated", ulm_connector: false }, `insert into public.study_sessions (id, local_date) values ('${id("a", 51)}', '2020-03-03')`)).toBe("");
  });
});
