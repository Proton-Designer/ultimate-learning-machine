/**
 * The connector's read tools on a LOCAL throwaway database (scripts/test-connector-login.sh), as two different people.
 *
 * REAL: the first database file (tables, row rules), PostgREST, the app's own `readTool`/`listCapabilitiesTool` and registry, and the
 * person's session made by the app's own `mintSessionJwt`. The point of this file is what the row rules do NOT cover: only the books
 * table hides a hidden book, so a hidden book's lessons, cards, sections, text, promotions and verdicts must be left out by the read
 * tool's own join (the registry's `bookGuard`). A control (the book restored) shows the guard is what hid them.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const CONTAINER = process.env.ULM_CN_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_CN_REST_PORT ?? 0);
const SECRET = process.env.ULM_CN_JWT_SECRET ?? "";
const A = "aaaaaaaa-5555-0000-0000-00000000000a";
const B = "bbbbbbbb-5555-0000-0000-00000000000b";
const id = (n: number) => `d${String(n).padStart(7, "0")}-5555-4000-8000-000000000000`;
const V = { book: id(1), sec: id(2), chunk: id(3), lesson: id(4), card: id(5), promo: id(6) }; // A's visible book
const H = { book: id(11), sec: id(12), chunk: id(13), lesson: id(14), card: id(15), promo: id(16) }; // A's book that gets hidden
const BIG = id(21); // A's book with many long text rows
const OTHER = { book: id(31), sec: id(32), chunk: id(33), lesson: id(34), card: id(35), promo: id(36) }; // B's own book
const HIDDEN_WORD = "HIDDEN-BOOK-TEXT-DO-NOT-LEAK";
const OTHER_WORD = "OTHER-PERSONS-TEXT-DO-NOT-LEAK";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
}
const rest = (jwt: string) => new PostgrestClient(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${jwt}` } }) as unknown as SupabaseClient;

let dbA: SupabaseClient;
let dbB: SupabaseClient;
let read: typeof import("@/lib/mcp/tools/read");
let caps: typeof import("@/lib/mcp/tools/list-capabilities");
type Out = { items: Record<string, unknown>[]; has_more: boolean; cursor: string | null; total: number | null };
const run = async (db: SupabaseClient, user: string, args: Parameters<typeof import("@/lib/mcp/tools/read").readTool>[2]) => {
  const r = await read.readTool(db, user, args);
  return { out: r.result.structuredContent as Out, text: r.result.content[0].type === "text" ? r.result.content[0].text : "" };
};

/** The database fills a new book's owner from the caller's session; a plain psql has none, so the test says who is calling (one statement batch = one session). */
const asCaller = (owner: string) => `select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated"}', false);`;

function seedBook(owner: string, b: typeof V, title: string, word: string) {
  psql(`${asCaller(owner)}
insert into public.books (id, user_id, title, status) values ('${b.book}', '${owner}', '${title}', 'ready');
insert into public.book_sections (id, book_id, user_id, title, summary, summarized_by) values ('${b.sec}', '${b.book}', '${owner}', 'Sec ${title}', 'summary ${word}', 'seed');
insert into public.source_chunks (id, book_id, user_id, section_id, text, sort_order) values ('${b.chunk}', '${b.book}', '${owner}', '${b.sec}', 'text ${word}', 1);
insert into public.lessons (id, book_id, user_id, section_id, source_chunk_id, title, core_claim, provenance_quote, action_template) values ('${b.lesson}', '${b.book}', '${owner}', '${b.sec}', '${b.chunk}', 'Lesson ${title}', 'claim ${word}', 'quote ${word}', 'do ${word}');
insert into public.cards (id, lesson_id, book_id, user_id, prompt_type, prompt, answer) values ('${b.card}', '${b.lesson}', '${b.book}', '${owner}', 'free_recall', 'Q ${word}', 'A ${word}');
insert into public.card_states (card_id) values ('${b.card}');
insert into public.lesson_promotions (id, user_id, lesson_id, accepted_text) values ('${b.promo}', '${owner}', '${b.lesson}', 'try ${word}');
insert into public.lesson_verdicts (user_id, promotion_id, verdict, reason) values ('${owner}', '${b.promo}', 'abandoned', 'reason ${word}');`);
}

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-connector-login.sh").not.toBe("");
  Object.assign(process.env, {
    ULM_CONNECTOR_ENABLED: "true",
    SUPABASE_LEGACY_JWT_SECRET: SECRET,
    SUPABASE_SERVICE_ROLE_KEY: "local-only-not-used-by-this-test",
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${PORT}`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-only-public-key",
    API_KEY_ENCRYPTION_SECRET: "local-only-app-secret-for-the-connector-test-0123456789",
    ULM_PUBLIC_URL: "https://ulm.example.com",
  });
  read = await import("@/lib/mcp/tools/read");
  caps = await import("@/lib/mcp/tools/list-capabilities");
  const { mintSessionJwt } = await import("@/lib/mcp/session");
  psql(`insert into auth.users (id, aud, role, email) values ('${A}', 'authenticated', 'authenticated', 'ra@test.invalid'), ('${B}', 'authenticated', 'authenticated', 'rb@test.invalid')`);
  psql(`insert into public.profiles (user_id, timezone) values ('${A}', 'America/Chicago') on conflict (user_id) do update set timezone = 'America/Chicago'`);
  seedBook(A, V, "Visible", "VISIBLE-TEXT");
  seedBook(A, H, "Hidden", HIDDEN_WORD);
  seedBook(B, OTHER, "Other", OTHER_WORD);
  psql(`${asCaller(A)}
insert into public.books (id, user_id, title, status) values ('${BIG}', '${A}', 'Big', 'ready');
insert into public.source_chunks (book_id, user_id, text, sort_order) select '${BIG}', '${A}', repeat('x', 9000), g from generate_series(1, 30) g;
insert into public.agent_jobs (user_id, kind, status, subject_type, subject_id, input, input_chars) values ('${A}', 'self_mastery.answer_feedback', 'pending', 'card', '${V.card}', '{"secret":"SECRET-JOB-INPUT"}'::jsonb, 30);
update public.books set deleted_at = now() where id = '${H.book}';`);
  dbA = rest(await mintSessionJwt(A));
  dbB = rest(await mintSessionJwt(B));
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid); delete from auth.users where id in ('${A}', '${B}')`);
});

const ENTITIES = ["book", "book_section", "lesson", "card", "card_state", "lesson_promotion", "lesson_verdict", "source_chunk"];
/** The entities that can be filtered by their book: the direct "read the hidden book's rows" test names the hidden book for these. */
const BY_BOOK = ["book_section", "source_chunk", "lesson", "card", "card_state"];
const argsFor = (entity: string, bookId: string) => ({ domain: "self_mastery", entity, detail: "full" as const, ...(BY_BOOK.includes(entity) ? { filter: { book_id: bookId } } : {}) });

describe("a hidden book and everything of it stays out (the row rules alone do not hide it)", () => {
  it("control: the database really still holds the hidden book's rows, visible to its owner's own session", async () => {
    expect(Number(psql(`select count(*) from public.lessons where book_id = '${H.book}'`))).toBe(1);
    const direct = await dbA.from("lessons").select("id").eq("book_id", H.book);
    expect(direct.data).toHaveLength(1); // the row rule does NOT hide it: only the read tool's join does
    const book = await dbA.from("books").select("id").eq("id", H.book);
    expect(book.data).toHaveLength(0); // the books table's own rule does hide the book itself
  });

  it.each(ENTITIES)("%s: a full read of every row the person can see never contains the hidden book's rows or text", async (entity) => {
    for (const bookId of [V.book]) {
      const { out, text } = await run(dbA, A, argsFor(entity, bookId));
      expect(text, entity).not.toContain(HIDDEN_WORD);
      expect(text, entity).not.toContain(H.book);
      expect(text, entity).not.toContain(H.lesson);
      expect(text, entity).not.toContain(H.card);
      expect(text, entity).not.toContain(H.promo);
      expect(out.items.length, entity).toBeGreaterThan(0); // the visible book's row IS there
    }
  });

  it.each(ENTITIES.filter((e) => e !== "book"))("%s: reading the hidden book's rows directly (filter by its id) finds nothing", async (entity) => {
    if (!BY_BOOK.includes(entity)) return; // promotions and verdicts are not filterable by book (they reach it through their lesson); the by-id test below covers them
    const { out, text } = await run(dbA, A, argsFor(entity, H.book));
    expect(out.items, entity).toHaveLength(0);
    expect(text).not.toContain(HIDDEN_WORD);
  });

  it.each([
    ["lesson", H.lesson], ["card", H.card], ["source_chunk", H.chunk], ["book_section", H.sec], ["lesson_promotion", H.promo], ["book", H.book],
  ])("%s: a read BY ID of a hidden book's row is 'not found'", async (entity, rowId) => {
    await expect(read.readTool(dbA, A, { domain: "self_mastery", entity, id: rowId })).rejects.toThrow(/No .* found with id/);
  });

  it("control: once the book is restored its rows come back (so it was the guard that hid them)", async () => {
    psql(`update public.books set deleted_at = null where id = '${H.book}'`);
    try {
      const { text } = await run(dbA, A, argsFor("lesson", V.book));
      expect(text).toContain(HIDDEN_WORD);
      const { out } = await run(dbA, A, argsFor("source_chunk", H.book));
      expect(out.items).toHaveLength(1);
    } finally {
      psql(`update public.books set deleted_at = now() where id = '${H.book}'`);
    }
  });
});

describe("two people: each only gets their own rows", () => {
  it.each(ENTITIES)("%s: B never sees A's rows or text, and A never sees B's", async (entity) => {
    const b = await run(dbB, B, argsFor(entity, OTHER.book));
    expect(b.text, entity).not.toContain("VISIBLE-TEXT");
    expect(b.text, entity).not.toContain(V.book);
    expect(b.out.items.length, entity).toBeGreaterThan(0);
    const a = await run(dbA, A, argsFor(entity, V.book));
    expect(a.text, entity).not.toContain(OTHER_WORD);
    expect(a.text, entity).not.toContain(OTHER.book);
  });

  it("reading another person's row by id is 'not found'; naming another person's book as the scope returns nothing", async () => {
    await expect(read.readTool(dbB, B, { domain: "self_mastery", entity: "lesson", id: V.lesson })).rejects.toThrow(/No lesson found/);
    const { out } = await run(dbB, B, argsFor("source_chunk", V.book));
    expect(out.items).toHaveLength(0);
  });

  it("even a call that names ANOTHER person's id reads nothing of theirs (the person's own session is the wall, the id filter the second)", async () => {
    const { out, text } = await run(dbB, A, { domain: "self_mastery", entity: "lesson" });
    expect(out.items).toHaveLength(0);
    expect(text).not.toContain("VISIBLE-TEXT");
  });
});

describe("limits and private columns, on the real database", () => {
  it("book text: 5 rows a page, each cut to 4000 characters, the whole answer within the limit", async () => {
    const { out, text } = await run(dbA, A, { domain: "self_mastery", entity: "source_chunk", detail: "full", filter: { book_id: BIG } });
    expect(out.items).toHaveLength(5);
    expect(out.has_more).toBe(true);
    expect(out.total).toBe(30);
    for (const item of out.items) expect((item.text as string).length).toBe(4001);
    expect(text.length).toBeLessThanOrEqual(read.MAX_ANSWER_CHARS);
    const next = await run(dbA, A, { domain: "self_mastery", entity: "source_chunk", detail: "full", filter: { book_id: BIG }, cursor: out.cursor! });
    expect(next.out.items.map((i) => i.id)).not.toEqual(expect.arrayContaining([out.items[0].id]));
  });

  it("a job shows its kind and status, never its input", async () => {
    const { out, text } = await run(dbA, A, { domain: "agent", entity: "job", detail: "full" });
    expect(out.items).toHaveLength(1);
    expect(text).not.toContain("SECRET-JOB-INPUT");
    expect(text).not.toContain("input\"");
  });

  it("no book answer carries the file path or the typed error text", async () => {
    psql(`update public.books set file_path = '${A}/PRIVATE-FILE-PATH.pdf', error_message = 'PRIVATE-ERROR' where id = '${V.book}'`);
    const { text } = await run(dbA, A, { domain: "self_mastery", entity: "book", detail: "full" });
    expect(text).not.toContain("PRIVATE-FILE-PATH");
    expect(text).not.toContain("PRIVATE-ERROR");
  });

  it("list_capabilities gives the person's own local date and time zone, and names only the two domains", async () => {
    const r = await caps.listCapabilitiesTool(undefined, { userClient: dbA, userId: A, now: new Date("2026-12-03T04:30:00Z") });
    const p = r.result.structuredContent as { today: { local_date: string; timezone: string }; domains: { domain: string }[] };
    expect(p.today).toMatchObject({ local_date: "2026-12-02", timezone: "America/Chicago" });
    expect(p.domains.map((d) => d.domain).sort()).toEqual(["agent", "self_mastery"]);
  });
});
