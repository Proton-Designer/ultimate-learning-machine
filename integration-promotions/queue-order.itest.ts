/**
 * The order new cards are started in (database file 20261203001400: get_session_queue) on a local throwaway database, as TWO different people with TWO books
 * each, a connector session and a signed-out visitor (scripts/test-promotions.sh).
 *
 * REAL: the database (the function, row rules, rankings and links as their files make them) and PostgREST, each called with that caller's own database client.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-1400-0000-0000-00000000000a";
const B = "bbbbbbbb-1400-0000-0000-00000000000b";
const FILE = "supabase/migrations/20261203001400_session_queue_new_order.sql";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 }).trim();
}
const claimsOf = (user: string) => `select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true)`;
const psqlAs = (user: string, sql: string) => psql(`begin; set local role authenticated; ${claimsOf(user)}; ${sql}; commit;`);
const client = (claims: Record<string, unknown>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;

let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let app: SupabaseClient<Database>;
let anon: SupabaseClient<Database>;

interface Idea {
  id: string;
  cards: string[];
}
interface Book {
  id: string;
  ideas: Idea[];
}
const names = new Map<string, string>();

function idea(user: string, book: string, name: string, cards = 1): Idea {
  const [section, chunk, id] = [randomUUID(), randomUUID(), randomUUID()];
  const made = Array.from({ length: cards }, () => randomUUID());
  psqlAs(
    user,
    `insert into public.book_sections (id, book_id, title) values ('${section}', '${book}', 'S');
     insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${section}', 't');
     insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('${id}', '${book}', '${section}', '${chunk}', '${name}', 'q');
     ${made.map((c) => `insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${c}', '${id}', '${book}', 'free_recall', '${c}', 'a'); insert into public.card_states (card_id, user_id, book_id, state) values ('${c}', '${user}', '${book}', 'new')`).join("; ")}`,
  );
  for (const c of made) names.set(c, name);
  return { id, cards: made };
}
function book(user: string, prefix: string, ideas: number): Book {
  const id = randomUUID();
  psqlAs(user, `insert into public.books (id, title, status) values ('${id}', '${prefix}', 'ready')`);
  return { id, ideas: Array.from({ length: ideas }, (_, i) => idea(user, id, `${prefix}${i + 1}`)) };
}
function rank(user: string, b: Book, tiers: Record<number, "core" | "useful" | "nice">) {
  psqlAs(user, `insert into public.book_rankings (user_id, book_id, ranked_at, ideas) values ('${user}', '${b.id}', now(), ${b.ideas.length}) on conflict do nothing`);
  for (const [n, tier] of Object.entries(tiers))
    psqlAs(user, `insert into public.lesson_importance (user_id, book_id, lesson_id, tier, reason) values ('${user}', '${b.id}', '${b.ideas[Number(n) - 1]!.id}', '${tier}', 'r')`);
}
function builds(user: string, b: Book, pairs: [number, number][]) {
  psqlAs(user, `insert into public.book_prerequisites (user_id, book_id, found_at) values ('${user}', '${b.id}', now()) on conflict do nothing`);
  for (const [n, needs] of pairs) psqlAs(user, `insert into public.lesson_prerequisites (user_id, book_id, lesson_id, needs_id) values ('${user}', '${b.id}', '${b.ideas[n - 1]!.id}', '${b.ideas[needs - 1]!.id}')`);
}

/** The new cards a queue starts, in order, as idea names. */
async function queue(db: SupabaseClient<Database>, limit = 1000): Promise<string[]> {
  const { data, error } = await db.rpc("get_session_queue", { p_limit_due: 0, p_limit_new: limit });
  if (error) throw error;
  return data.filter((r) => r.reason === "new").sort((a, b) => a.queue_position - b.queue_position).map((r) => names.get(r.card_id) ?? "?");
}
const of = (list: string[], prefix: string) => list.filter((n) => n.startsWith(prefix));
/** The order as it was before this file: each book's cards by the id of their state. */
const asBefore = (b: Book) => psql(`select card_id from public.card_states where book_id = '${b.id}' and state = 'new' order by id`).split("\n").map((c) => names.get(c)!);

let x: Book;
let y: Book;

beforeAll(() => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@queue.test'), ('${B}', 'b@queue.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  // exactly as lib/mcp/session.ts marks a connector session
  app = client({ sub: A, role: "authenticated", ulm_connector: true });
  anon = client({ role: "anon" });
});
beforeEach(() => {
  psql(`delete from public.books where user_id in ('${A}', '${B}')`);
  names.clear();
  x = book(A, "x", 5);
  y = book(A, "y", 3);
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("new cards are started in the person's own order", () => {
  it("without a ranking or links the order is as it was, and the two books take turns", async () => {
    const got = await queue(dbA);
    expect(of(got, "x")).toEqual(asBefore(x));
    expect(of(got, "y")).toEqual(asBefore(y));
    // turns: while both books have cards left, each pair of places holds one of each
    for (let i = 0; i < 6; i += 2) expect(new Set(got.slice(i, i + 2).map((n) => n[0]))).toEqual(new Set(["x", "y"]));
  });

  it("core ideas first, then useful (also an idea the ranking doesn't hold), then nice to know; the other book still takes its turns", async () => {
    rank(A, x, { 1: "nice", 2: "useful", 4: "core", 5: "nice" });
    const got = await queue(dbA);
    const mine = of(got, "x");
    expect(mine[0]).toBe("x4");
    expect(new Set(mine.slice(1, 3))).toEqual(new Set(["x2", "x3"]));
    expect(new Set(mine.slice(3))).toEqual(new Set(["x1", "x5"]));
    expect(of(got, "y")).toEqual(asBefore(y));
    for (let i = 0; i < 6; i += 2) expect(new Set(got.slice(i, i + 2).map((n) => n[0]))).toEqual(new Set(["x", "y"]));
    // a short session gets the core idea
    expect(of(await queue(dbA, 2), "x")).toEqual(["x4"]);
  });

  it("an idea comes after the ideas it builds on, which are taken as early as it is", async () => {
    rank(A, x, { 1: "core", 2: "nice", 3: "useful", 4: "nice", 5: "useful" });
    // the core idea 1 builds on 2, which builds on 4 (both only nice to know)
    builds(A, x, [[1, 2], [2, 4]]);
    const mine = of(await queue(dbA), "x");
    expect(mine.slice(0, 3)).toEqual(["x4", "x2", "x1"]);
    expect(new Set(mine.slice(3))).toEqual(new Set(["x3", "x5"]));
  });

  it("links without a ranking only move an idea behind its foundations", async () => {
    builds(A, x, [[1, 2], [1, 3], [3, 4]]);
    const mine = of(await queue(dbA), "x");
    const at = (n: string) => mine.indexOf(n);
    expect(at("x1")).toBeGreaterThan(at("x2"));
    expect(at("x1")).toBeGreaterThan(at("x3"));
    expect(at("x3")).toBeGreaterThan(at("x4"));
    expect(mine).toHaveLength(5);
  });

  it("a foundation already begun holds nothing back, and pulls nothing forward", async () => {
    rank(A, x, { 1: "core", 2: "nice", 3: "useful", 4: "nice", 5: "useful" });
    builds(A, x, [[1, 2], [2, 4]]);
    const second = idea(A, x.id, "x6", 2);
    builds(A, { ...x, ideas: [...x.ideas, second] }, [[5, 6]]);
    // idea 2 has been answered once, and one of idea 6's two cards
    psql(`update public.card_states set state = 'review', due_at = now() + interval '9 days', last_review_at = now(), stability = 5, difficulty = 5, reps = 1, last_rating = 3 where card_id in ('${x.ideas[1]!.cards[0]}', '${second.cards[0]}')`);
    const mine = of(await queue(dbA), "x");
    expect(mine[0]).toBe("x1");
    // 4 is no longer pulled forward: nothing still to be begun needs it
    expect(mine.slice(-1)).toEqual(["x4"]);
    expect(mine).toHaveLength(5);
  });

  it("a circle made by hand cannot hang the queue", async () => {
    builds(A, x, [[1, 2], [2, 1], [3, 1]]);
    expect(of(await queue(dbA), "x")).toHaveLength(5);
  });
});

describe("whose cards, whose ranking", () => {
  it("each person gets only their own cards, ordered by their own ranking", async () => {
    const [bx, by] = [book(B, "p", 3), book(B, "q", 2)];
    rank(A, x, { 4: "core" });
    rank(B, bx, { 3: "core", 1: "nice" });
    builds(B, by, [[1, 2]]);
    const mine = await queue(dbA);
    const theirs = await queue(dbB);
    expect(mine).toHaveLength(8);
    expect(mine.every((n) => /^[xy]/.test(n))).toBe(true);
    expect(of(mine, "x")[0]).toBe("x4");
    expect(theirs).toHaveLength(5);
    expect(of(theirs, "p")).toEqual(["p3", "p2", "p1"]);
    expect(of(theirs, "q")).toEqual(["q2", "q1"]);
  });

  it("where no row rule applies the function still serves only the caller's own cards", () => {
    book(B, "p", 3);
    const got = psql(`begin; ${claimsOf(B)}; select string_agg(card_id::text, ',') from public.get_session_queue(0, 100); commit;`).split("\n").pop()!.split(",");
    expect(got.map((c) => names.get(c)).sort()).toEqual(["p1", "p2", "p3"]);
  });

  it("a connected app reads no ranking or links, so it gets the order as before; a signed-out visitor gets nothing", async () => {
    rank(A, x, { 4: "core" });
    builds(A, y, [[1, 2], [2, 3]]);
    const theirs = await queue(app);
    expect(of(theirs, "x")).toEqual(asBefore(x));
    expect(of(theirs, "y")).toEqual(asBefore(y));
    expect((await anon.rpc("get_session_queue", { p_limit_due: 5, p_limit_new: 5 })).error?.code).toBe("42501");
  });

  it("applying the file again changes neither the function nor who may call it", () => {
    const shape = () =>
      psql(`select prosecdef::text || '|' || coalesce(array_to_string(proconfig, ','), '-') || '|' || has_function_privilege('anon', oid, 'execute')::text || '|' || has_function_privilege('authenticated', oid, 'execute')::text || '|' || md5(prosrc) from pg_proc where proname = 'get_session_queue'`);
    const before = shape();
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(FILE), stdio: ["pipe", "pipe", "pipe"] });
    expect(shape()).toBe(before);
    // the caller's own rights, no setting of its own, not for signed-out people
    expect(before.startsWith("false|-|false|true|")).toBe(true);
  });
});
