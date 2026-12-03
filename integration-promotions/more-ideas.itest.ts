/**
 * "Add this idea" (ideas past a book's first 6 to 60) on a local throwaway database, as TWO different people and a signed-out visitor
 * (scripts/test-promotions.sh). REAL: the database, PostgREST and the app's own code with each caller's own client. FAKE: only the AI request.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const sent: string[] = [];
let verdict = "SUPPORTS";
let who: { supabase: unknown; userId: string };
vi.mock("@/lib/ai/gateway", () => ({
  gatewayChat: async (_c: unknown, _u: string, _f: string, messages: { content: string }[]) => {
    sent.push(messages.map((m) => m.content).join("\n"));
    const check = messages[1]!.content.includes("Now judge this pair");
    await new Promise((r) => setTimeout(r, 30));
    return { ok: true, attempts: 1, content: JSON.stringify(check ? { verdict } : { free_recall_prompt: "What does this lesson say about planning your study?", application_prompt: "An exam is in ten days and you have one free evening. What do you do?", application_answer: "Split the evening into short sittings.", why_prompt: "Why does waiting help here?" }) };
  },
}));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: async () => who }));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-6666-0000-0000-00000000000a";
const B = "bbbbbbbb-6666-0000-0000-00000000000b";
const id = (p: "a" | "b", k: number) => `${k.toString(16).padStart(8, "0")}-6666-4000-8000-0000000000${p}1`;
const psql = (sql: string) => execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const psqlAs = (user: string, sql: string) =>
  psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
const client = (claims: Record<string, string>) => new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;

let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let add: typeof import("@/lib/self-mastery/more-ideas/add");
let list: typeof import("@/lib/self-mastery/more-ideas/list");

/** Book 1 ready (10 studied, rank 4; 11 to 14 waiting), book 2 in the bin (20 waiting), book 3 still processing (30 waiting). */
function seed(user: string, p: "a" | "b") {
  psqlAs(user, `insert into public.books (id, title, status) values ('${id(p, 1)}', 'One ${p}', 'ready'), ('${id(p, 2)}', 'Bin ${p}', 'ready'), ('${id(p, 3)}', 'Busy ${p}', 'processing')`);
  for (const [k, book] of [[10, 1], [11, 1], [12, 1], [13, 1], [14, 1], [20, 2], [30, 3]] as const)
    psqlAs(
      user,
      `insert into public.book_sections (id, book_id, title) values ('${id(p, 100 + k)}', '${id(p, book)}', 'S');
       insert into public.source_chunks (id, book_id, section_id, text) values ('${id(p, 200 + k)}', '${id(p, book)}', '${id(p, 100 + k)}', 't');
       insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, mechanism, provenance_quote) values ('${id(p, k)}', '${id(p, book)}', '${id(p, 100 + k)}', '${id(p, 200 + k)}', 'Lesson ${k} ${p}mark', 'Reviews apart beat cramming', 'Forgetting a little makes recall stronger', 'quote ${p}mark')`,
    );
  psql(`update public.lessons set status = 'archived' where user_id = '${user}' and id <> '${id(p, 10)}'; update public.lessons set rank = 4 where id = '${id(p, 10)}'; update public.books set deleted_at = now() where id = '${id(p, 2)}'`);
  psqlAs(user, `insert into public.cards (id, lesson_id, book_id, user_id, prompt_type, prompt, answer, sort_order) values ('${id(p, 300)}', '${id(p, 10)}', '${id(p, 1)}', '${user}', 'free_recall', 'studied', 'a', 0); insert into public.card_states (card_id, user_id, book_id, state) values ('${id(p, 300)}', '${user}', '${id(p, 1)}', 'new')`);
}
const lesson = (l: string) => psql(`select status, rank from public.lessons where id = '${l}'`);
const cards = (l: string) => Number(psql(`select count(*) from public.cards c join public.card_states s on s.card_id = c.id and s.user_id = c.user_id and s.book_id = c.book_id and s.state = 'new' where c.lesson_id = '${l}'`));

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@more.test'), ('${B}', 'b@more.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  seed(A, "a");
  seed(B, "b");
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  add = await import("@/lib/self-mastery/more-ideas/add");
  list = await import("@/lib/self-mastery/more-ideas/list");
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});
beforeEach(() => {
  sent.length = 0;
  verdict = "SUPPORTS";
});

describe("more ideas, as two people", () => {
  it("the list is the person's own waiting ideas of that book", async () => {
    who = { supabase: dbA, userId: A };
    const mine = await list.loadMoreIdeas(id("a", 1));
    expect(mine).toMatchObject({ total: 4 });
    expect(JSON.stringify(mine)).not.toContain("Lesson 10");
    expect(await list.loadMoreIdeas(id("b", 1))).toEqual({ total: 0, ideas: [] });
  });

  it("an added idea is in the book, has cards with a place in review, comes up as new, and changes nothing already studied", async () => {
    const before = psql(`select s.* from public.card_states s where s.card_id = '${id("a", 300)}'`);
    expect(await add.addIdea(dbA, A, id("a", 11))).toEqual({ status: "added" });
    expect(sent).toHaveLength(2);
    expect(lesson(id("a", 11))).toBe("active|5");
    expect(cards(id("a", 11))).toBeGreaterThanOrEqual(3);
    expect(psql(`select s.* from public.card_states s where s.card_id = '${id("a", 300)}'`)).toBe(before);
    const queue = (await dbA.rpc("get_session_queue", { p_limit_due: 10, p_limit_new: 50 })).data ?? [];
    const own = psql(`select id from public.cards where lesson_id = '${id("a", 11)}'`).split("\n");
    expect(own.every((c) => queue.some((q) => q.card_id === c && q.reason === "new"))).toBe(true);
    expect(psql(`select lesson_count from public.books where id = '${id("a", 1)}'`)).toBe("2");
  });

  it("not supported by its quote: rejected, no cards, off the list", async () => {
    verdict = "CONTRADICTS";
    expect(await add.addIdea(dbA, A, id("a", 12))).toEqual({ status: "rejected" });
    expect(lesson(id("a", 12))).toBe("rejected|");
    expect(cards(id("a", 12))).toBe(0);
  });

  it("another person's idea (even asked for under their id), one already added, one in a binned or unfinished book: nothing sent, nothing changed", async () => {
    for (const [user, l] of [[A, id("b", 11)], [B, id("b", 11)], [A, id("a", 11)], [A, id("a", 20)], [A, id("a", 30)]] as const) expect(await add.addIdea(dbA, user, l)).toEqual({ status: "gone" });
    expect(await add.addIdea(client({ role: "anon" }), B, id("b", 11))).toMatchObject({ status: "failed" });
    expect(sent).toEqual([]);
    expect(lesson(id("b", 11))).toBe("archived|");
  });

  it("an idea with the same title as one in the book, or as an earlier one in the list, is not offered; leftover cards of a failed try are replaced", async () => {
    psql(`update public.lessons set title = ' lesson 10  bmark' where id = '${id("b", 12)}'; update public.lessons set title = 'LESSON 11 bmark' where id = '${id("b", 14)}'`);
    who = { supabase: dbB, userId: B };
    const mine = await list.loadMoreIdeas(id("b", 1));
    expect(mine).toMatchObject({ total: 2 });
    expect(JSON.stringify(mine)).not.toMatch(/lesson 10/i);
    psqlAs(B, `insert into public.cards (lesson_id, book_id, user_id, prompt_type, prompt, answer, sort_order) values ('${id("b", 11)}', '${id("b", 1)}', '${B}', 'free_recall', 'left over', 'a', 0)`);
    expect(await add.addIdea(dbB, B, id("b", 11))).toEqual({ status: "added" });
    expect(psql(`select count(*) from public.cards where lesson_id = '${id("b", 11)}' and prompt = 'left over'`)).toBe("0");
  });

  it("two presses at once: added once, its cards are there once", async () => {
    const both = await Promise.all([add.addIdea(dbB, B, id("b", 13)), add.addIdea(dbB, B, id("b", 13))]);
    expect(both.map((r) => r.status).sort()).toEqual(["added", "gone"]);
    expect(cards(id("b", 13))).toBe(Number(psql(`select count(distinct prompt_type) from public.cards where lesson_id = '${id("b", 13)}'`)));
  });
});
