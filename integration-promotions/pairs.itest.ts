/**
 * Agree or clash across books (database file 20261203001700) on a local throwaway database, as TWO different people (scripts/test-promotions.sh).
 *
 * REAL: the database with its row rules, PostgREST and the app's own reading, asking and saving code, each with that person's own database client.
 * Faked: only the AI call (what is sent to it is looked at, what it answers is chosen).
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const sent: { user: string; text: string }[] = [];
const ai = vi.hoisted(() => ({ reply: null as null | ((n: number) => string) }));
const whole = (n: number) => JSON.stringify({ pairs: Array.from({ length: n }, (_, i) => ({ n: i + 1, verdict: "disagree", a: "one side", b: "other side" })) });
vi.mock("@/lib/ai/gateway", () => ({
  hasUsableIngestionKey: async () => ({ usable: true }),
  gatewayChat: async (_c: unknown, user: string, _f: string, messages: { content: string }[]) => {
    sent.push({ user, text: messages[1]!.content });
    const n = (JSON.parse(messages[1]!.content.replace(/^<pairs>\n|\n<\/pairs>$/g, "")) as unknown[]).length;
    return { ok: true, content: (ai.reply ?? whole)(n) };
  },
}));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-9999-0000-0000-00000000000a";
const B = "bbbbbbbb-9999-0000-0000-00000000000b";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
const psqlAs = (user: string, sql: string) => psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
const client = (claims: Record<string, string | boolean>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims as Record<string, string>)}` } }) as unknown as SupabaseClient<Database>;

let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let search: typeof import("@/lib/self-mastery/pairs/search");
let store: typeof import("@/lib/self-mastery/pairs/store");
let forMap: typeof import("@/lib/self-mastery/pairs/for-map");
let concepts: typeof import("@/lib/self-mastery/concepts/fetch-concepts");

function lesson(user: string, book: string, title: string, claim: string) {
  const [section, chunk, id] = [randomUUID(), randomUUID(), randomUUID()];
  psqlAs(
    user,
    `insert into public.book_sections (id, book_id, title) values ('${section}', '${book}', 'S');
     insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${section}', 't');
     insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, provenance_quote) values ('${id}', '${book}', '${section}', '${chunk}', '${title}', '${claim}', 'q')`,
  );
  psql(`update public.lessons set status = 'active', rank = 1 where id = '${id}'`);
  return id;
}
function book(user: string, title: string) {
  const id = randomUUID();
  psqlAs(user, `insert into public.books (id, title, status) values ('${id}', '${title}', 'ready')`);
  return id;
}
const rows = (user: string) => Number(psql(`select count(*) from public.pair_comparisons where user_id = '${user}'`));
const shown = async (db: SupabaseClient<Database>, user: string) => {
  const map = await concepts.fetchConceptMap(db, user);
  const view = await forMap.loadMapPairs(db, user, map.concepts, "UTC");
  if (view.status !== "ok") throw new Error(view.status);
  return view.pairs;
};

let up: string;
let down: string;
let downBook: string;
beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@pairs.test'), ('${B}', 'b@pairs.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  search = await import("@/lib/self-mastery/pairs/search");
  store = await import("@/lib/self-mastery/pairs/store");
  forMap = await import("@/lib/self-mastery/pairs/for-map");
  concepts = await import("@/lib/self-mastery/concepts/fetch-concepts");
  const upBook = book(A, "Up");
  downBook = book(A, "Down");
  up = lesson(A, upBook, "Raise your prices", "raise prices to earn more money from each customer");
  down = lesson(A, downBook, "Lower your prices", "lower prices to earn more money from each customer");
  const theirs1 = book(B, "TheirsOne");
  const theirs2 = book(B, "TheirsTwo");
  lesson(B, theirs1, "THEIRSECRET raise your prices", "raise prices to earn more money from each customer");
  lesson(B, theirs2, "THEIROTHER lower your prices", "lower prices to earn more money from each customer");
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});
beforeEach(() => {
  sent.length = 0;
  ai.reply = null;
});

describe("agree or clash across books, as two people", () => {
  it("an answer that cannot be read saves nothing and says so; the next press may try again", async () => {
    ai.reply = () => "They seem to differ.";
    expect(await search.findDisagreement(dbA, A)).toEqual({ status: "failed", message: search.WORDS.not_whole });
    expect(rows(A)).toBe(0);
    expect(sent).toHaveLength(1);
  });
  it("one press: one request with that person's own ideas only; saved and shown to them alone", async () => {
    const out = await search.findDisagreement(dbA, A);
    expect(out).toMatchObject({ status: "saved" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("Raise your prices");
    expect(sent[0]!.text).not.toContain("THEIR");
    expect(rows(A)).toBe(1);
    const mine = await shown(dbA, A);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.verdict).toBe("disagree");
    expect(mine[0]!.sides.map((s) => s.lessonId).sort()).toEqual([up, down].sort());
    expect(await shown(dbB, B)).toEqual([]);
    // asked for the other person with one's own session: the row rules give nothing
    expect(await store.loadPairs(dbB, A)).toEqual({ available: true, pairs: [] });
  });
  it("an answered pair is not paid for again", async () => {
    expect(await search.findDisagreement(dbA, A)).toEqual({ status: "failed", message: search.WORDS.no_more });
    expect(sent).toHaveLength(0);
  });
  it("an idea that now reads differently: the old answer is not shown, and the pair may be asked again", async () => {
    psql(`update public.lessons set core_claim = 'raise prices to earn more money from each customer every year' where id = '${up}'`);
    expect(await shown(dbA, A)).toEqual([]);
    expect(await search.findDisagreement(dbA, A)).toMatchObject({ status: "saved" });
    expect(rows(A)).toBe(1);
    expect(await shown(dbA, A)).toHaveLength(1);
  });
  it("a book in the bin: its answer is not shown; nobody else's session changes or removes a row; a connector sees nothing", async () => {
    await dbB.from("pair_comparisons").delete().eq("user_id", A);
    await dbB.from("pair_comparisons").update({ verdict: "agree" }).eq("user_id", A);
    expect(psql(`select verdict from public.pair_comparisons where user_id = '${A}'`)).toBe("disagree");
    const connector = client({ sub: A, role: "authenticated", ulm_connector: true });
    expect(await store.loadPairs(connector, A)).toEqual({ available: true, pairs: [] });
    await expect(store.claimSearch(connector, randomUUID())).rejects.toBeTruthy();
    psql(`update public.books set deleted_at = now() where id = '${downBook}'`);
    expect(await shown(dbA, A)).toEqual([]);
    psql(`update public.books set deleted_at = null where id = '${downBook}'`);
    expect(await shown(dbA, A)).toHaveLength(1);
  });
  it("while one search runs a second press sends nothing", async () => {
    psql(`delete from public.pair_comparisons where user_id = '${A}'`);
    expect(await store.claimSearch(dbA, randomUUID())).toBe("claimed");
    expect(await search.findDisagreement(dbA, A)).toEqual({ status: "failed", message: search.WORDS.busy });
    expect(sent).toHaveLength(0);
    psql(`delete from public.pair_searches where user_id = '${A}'`);
  });
  it("an idea removed while the AI answers: nothing is saved", async () => {
    ai.reply = (n) => {
      psql(`update public.books set deleted_at = now() where id = '${downBook}'`);
      return whole(n);
    };
    expect(await search.findDisagreement(dbA, A)).toEqual({ status: "failed", message: search.WORDS.changed });
    expect(rows(A)).toBe(0);
    psql(`update public.books set deleted_at = null where id = '${downBook}'`);
  });
  it("applying the file again keeps the rows and the rules; an answer goes with its idea", async () => {
    ai.reply = null;
    expect(await search.findDisagreement(dbA, A)).toMatchObject({ status: "saved" });
    const { readFileSync } = await import("node:fs");
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync("supabase/migrations/20261203001700_pair_comparisons.sql", "utf8") });
    expect(rows(A)).toBe(1);
    expect(await shown(dbB, B)).toEqual([]);
    psql(`delete from public.lessons where id = '${down}'`);
    expect(rows(A)).toBe(0);
  });
});
