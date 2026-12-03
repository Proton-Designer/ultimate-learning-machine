/**
 * "Set its scenario in my work" on a local throwaway database, as TWO different people and a signed-out visitor (scripts/test-promotions.sh).
 * REAL: the database, PostgREST and the app's own code with each caller's own client. FAKE: only the AI request.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const sent: string[] = [];
let during: () => void = () => {};
const GOOD = { scenario_prompt: "Your new hire must know forty recipes by next month. Which idea applies and what would you do?", answer: "Give them ten minutes on different days." };
vi.mock("@/lib/ai/gateway", () => ({
  gatewayChat: async (_c: unknown, _u: string, _f: string, messages: { content: string }[]) => {
    sent.push(messages.map((m) => m.content).join("\n"));
    during();
    return { ok: true, attempts: 1, content: JSON.stringify(GOOD) };
  },
}));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-5555-0000-0000-00000000000a";
const B = "bbbbbbbb-5555-0000-0000-00000000000b";
const id = (p: "a" | "b", k: number) => `${k.toString(16).padStart(8, "0")}-5555-4000-8000-0000000000${p}1`;
const psql = (sql: string) => execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const psqlAs = (user: string, sql: string) =>
  psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
const client = (claims: Record<string, string>) => new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;

let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let mine: typeof import("@/lib/self-mastery/scenario-mine");

/** Ready book 1: lessons 10 (new scenario and a recall card), 11 (scenario begun), 12 (scenario paused), 13 (archived). Book 2 in the bin: lesson 20. */
function seed(user: string, p: "a" | "b") {
  psqlAs(user, `insert into public.books (id, title, status) values ('${id(p, 1)}', 'One ${p}', 'ready'), ('${id(p, 2)}', 'Bin ${p}', 'ready')`);
  for (const [k, book] of [[10, 1], [11, 1], [12, 1], [13, 1], [20, 2]] as const)
    psqlAs(
      user,
      `insert into public.book_sections (id, book_id, title) values ('${id(p, 100 + k)}', '${id(p, book)}', 'S');
       insert into public.source_chunks (id, book_id, section_id, text) values ('${id(p, 200 + k)}', '${id(p, book)}', '${id(p, 100 + k)}', 't');
       insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, provenance_quote) values ('${id(p, k)}', '${id(p, book)}', '${id(p, 100 + k)}', '${id(p, 200 + k)}', 'Space it ${k}', 'Reviews apart beat cramming', 'q');
       insert into public.cards (id, lesson_id, book_id, user_id, prompt_type, prompt, answer, sort_order) values ('${id(p, 300 + k)}', '${id(p, k)}', '${id(p, book)}', '${user}', 'application', 'general ${k}', 'a', 1), ('${id(p, 400 + k)}', '${id(p, k)}', '${id(p, book)}', '${user}', 'free_recall', 'recall ${k}', 'a', 0);
       insert into public.card_states (card_id, user_id, book_id, state) values ('${id(p, 300 + k)}', '${user}', '${id(p, book)}', 'new'), ('${id(p, 400 + k)}', '${user}', '${id(p, book)}', 'new')`,
    );
  psql(`update public.lessons set status = 'active' where user_id = '${user}'; update public.lessons set status = 'archived' where id = '${id(p, 13)}'; update public.card_states set state = 'review', due_at = now() where card_id = '${id(p, 311)}'; update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id = '${id(p, 312)}'; update public.books set deleted_at = now() where id = '${id(p, 2)}'`);
  psqlAs(user, `insert into public.user_context (user_id, role, businesses, goals) values ('${user}', 'Role of ${p}', '', '')`);
}
const prompt = (card: string) => psql(`select prompt from public.cards where id = '${card}'`);
const others = () => psql(`select md5(string_agg(c.id::text || c.prompt || c.answer || s.state::text, '|' order by c.id)) from public.cards c join public.card_states s on s.card_id = c.id where c.user_id in ('${A}','${B}') and c.id <> '${id("a", 310)}'`);

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@mine.test'), ('${B}', 'b@mine.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  seed(A, "a");
  seed(B, "b");
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  mine = await import("@/lib/self-mastery/scenario-mine");
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});
beforeEach(() => {
  sent.length = 0;
  during = () => {};
});

describe("one scenario question in the person's own work, as two people", () => {
  it("only that question's words change; it stays new; only the person's own About you goes", async () => {
    const before = others();
    expect(await mine.rewriteScenario(dbA, A, id("a", 10))).toEqual({ status: "rewritten" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Role of a");
    expect(sent[0]).not.toContain("Role of b");
    expect(prompt(id("a", 310))).toBe(GOOD.scenario_prompt);
    expect(psql(`select state from public.card_states where card_id = '${id("a", 310)}'`)).toBe("new");
    expect(others()).toBe(before);
  });
  it("another person's idea (even asked for under their id), one begun, a paused one, one not in the book, one in a binned book: nothing sent, nothing changed", async () => {
    const before = others();
    for (const [user, l] of [[A, id("b", 10)], [B, id("b", 10)], [A, id("a", 13)], [A, id("a", 20)]] as const) expect(await mine.rewriteScenario(dbA, user, l)).toEqual({ status: "gone" });
    expect(await mine.rewriteScenario(dbA, A, id("a", 11))).toEqual({ status: "answered" });
    expect(await mine.rewriteScenario(dbA, A, id("a", 12))).toEqual({ status: "paused" });
    expect(await mine.rewriteScenario(client({ role: "anon" }), B, id("b", 10))).toMatchObject({ status: "failed" });
    expect(sent).toEqual([]);
    expect(others()).toBe(before);
  });
  it("answered while the AI was writing: it keeps its words", async () => {
    during = () => psql(`update public.card_states set state = 'learning', due_at = now() where card_id = '${id("b", 310)}'`);
    expect(await mine.rewriteScenario(dbB, B, id("b", 10))).toEqual({ status: "answered" });
    expect(prompt(id("b", 310))).toBe("general 10");
  });
});
