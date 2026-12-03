/**
 * "How would both authors handle this?" (card F14) on a local throwaway database, as TWO different people (scripts/test-promotions.sh). No database file
 * of its own: what is shown here is that the app's reading, on the real database with its row rules, gives each person only their own finished books and
 * that nothing is sent for anything else.
 *
 * REAL: the database, PostgREST and the app's own reading and asking code, each with that person's own database client. Faked: only the AI call (what is
 * sent to it is looked at).
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import { IDEAS_PER_BOOK } from "@/lib/self-mastery/two-authors/rules";
import type { Database } from "@/lib/supabase/database.types";

const sent: { user: string; text: string }[] = [];
vi.mock("@/lib/ai/gateway", () => ({
  gatewayChat: async (_c: unknown, user: string, _f: string, messages: { content: string }[]) => {
    sent.push({ user, text: messages[1]!.content });
    return { ok: true, content: '{"a":{"answer":"one","ideas":["a1","b1"]},"b":{"answer":"two","ideas":["b2"]},"compare":"close"}' };
  },
}));
// who is signed in, for the book page's own reading code
const signedIn = vi.hoisted(() => ({ client: null as unknown, id: "" }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: async () => ({ supabase: signedIn.client, userId: signedIn.id }) }));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-8888-0000-0000-00000000000a";
const B = "bbbbbbbb-8888-0000-0000-00000000000b";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
const psqlAs = (user: string, sql: string) => psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
const client = (claims: Record<string, string>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;

let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let books: typeof import("@/lib/self-mastery/two-authors/books");
let asking: typeof import("@/lib/self-mastery/two-authors/ask");

function lesson(user: string, book: string, word: string, rank: number | null, status = "active") {
  const [section, chunk, id] = [randomUUID(), randomUUID(), randomUUID()];
  psqlAs(
    user,
    `insert into public.book_sections (id, book_id, title) values ('${section}', '${book}', 'S');
     insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${section}', 't');
     insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, action_template, provenance_quote) values ('${id}', '${book}', '${section}', '${chunk}', '${word}', '${word} claim', '${word} action', 'q')`,
  );
  psql(`update public.lessons set status = '${status}', rank = ${rank ?? "null"} where id = '${id}'`);
  return id;
}
function book(user: string, title: string, words: string[]) {
  const id = randomUUID();
  psqlAs(user, `insert into public.books (id, title, author, status) values ('${id}', '${title}', 'Author of ${title}', 'ready')`);
  return { id, lessons: words.map((w, i) => lesson(user, id, w, i)) };
}

let one: ReturnType<typeof book>;
let two: ReturnType<typeof book>;
let theirs: ReturnType<typeof book>;
beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@twoauthors.test'), ('${B}', 'b@twoauthors.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  books = await import("@/lib/self-mastery/two-authors/books");
  asking = await import("@/lib/self-mastery/two-authors/ask");
  one = book(A, "Apples", ["MINEONEFIRST", "MINEONESECOND"]);
  two = book(A, "Beans", ["MINETWOFIRST", "MINETWOSECOND"]);
  lesson(A, two.id, "MINEARCHIVED", null, "archived");
  theirs = book(B, "Secrets", ["THEIRSECRET", "THEIROTHER"]);
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("two people", () => {
  it("each picks only from their own finished books that have an idea", async () => {
    const empty = randomUUID();
    const busy = book(A, "Busy", ["BUSY"]);
    const binned = book(A, "Binned", ["BINNED"]);
    psqlAs(A, `insert into public.books (id, title, status) values ('${empty}', 'Empty', 'ready')`);
    psql(`update public.books set status = 'processing' where id = '${busy.id}'; update public.books set deleted_at = now() where id = '${binned.id}'`);
    expect((await books.loadFinishedBooks(dbA, A)).map((b) => b.title)).toEqual(["Apples", "Beans"]);
    expect((await books.loadFinishedBooks(dbB, B)).map((b) => b.title)).toEqual(["Secrets"]);
    // asked for the other person with one's own session: the row rules give nothing
    expect(await books.loadFinishedBooks(dbB, A)).toEqual([]);
    for (const wrong of [busy.id, binned.id, empty]) expect(await books.loadBookIdeas(dbA, A, wrong)).toBeNull();
    expect(await books.loadBookIdeas(dbA, A, theirs.id)).toBeNull();
    expect(await books.loadBookIdeas(dbB, A, one.id)).toBeNull();
  });

  it("nothing is sent when either book is another person's", async () => {
    sent.length = 0;
    for (const [x, y] of [[one.id, theirs.id], [theirs.id, two.id]] as const) expect(await asking.askTwoAuthors(dbA, A, x, y, "p")).toEqual({ status: "blocked", blocker: "no_book" });
    expect(await asking.askTwoAuthors(dbB, B, one.id, theirs.id, "p")).toEqual({ status: "blocked", blocker: "no_book" });
    expect(sent).toEqual([]);
  });

  it("sends the person's own active ideas of the two books, and names back only those of the right book", async () => {
    sent.length = 0;
    const out = await asking.askTwoAuthors(dbA, A, one.id, two.id, "THEPROBLEM");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.user).toBe(A);
    for (const word of ["THEPROBLEM", "MINEONEFIRST", "MINEONESECOND claim", "MINETWOSECOND action", "Author of Beans"]) expect(sent[0]!.text).toContain(word);
    expect(sent[0]!.text).not.toMatch(/THEIR|MINEARCHIVED|Secrets/);
    expect(out).toMatchObject({
      status: "answered",
      a: { title: "Apples", ideas: [{ lessonId: one.lessons[0], title: "MINEONEFIRST" }], sent: 2, total: 2 },
      b: { title: "Beans", ideas: [{ lessonId: two.lessons[1], title: "MINETWOSECOND" }], sent: 2, total: 2 },
    });
  });

  it(`sends the first ${IDEAS_PER_BOOK} in the order the book's own page lists them, which is by rank and not by page`, async () => {
    const big = book(A, "Zebra", []);
    // ranks run against the order of making
    const made = Array.from({ length: IDEAS_PER_BOOK + 5 }, (_, i) => lesson(A, big.id, `Z${i}`, IDEAS_PER_BOOK + 5 - i));
    signedIn.client = dbA;
    signedIn.id = A;
    const { getBookDetail } = await import("@/lib/self-mastery/get-book-detail");
    const onPage = (await getBookDetail(big.id))!.lessons.map((l) => l.id);
    expect(onPage).toEqual([...made].reverse());
    const found = (await books.loadBookIdeas(dbA, A, big.id))!;
    expect(found.ideas.map((i) => i.lessonId)).toEqual(onPage.slice(0, IDEAS_PER_BOOK));
    expect(found.total).toBe(IDEAS_PER_BOOK + 5);
  });
});
