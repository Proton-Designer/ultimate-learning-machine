/**
 * An idea's example (database file 20261203001800) on a local throwaway database (scripts/test-promotions.sh).
 * REAL: the database, PostgREST and the app's own writing of cards and reading of examples, with the worker's server client and two people's own clients.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-1818-0000-0000-00000000000a";
const B = "bbbbbbbb-1818-0000-0000-00000000000b";
const psql = (sql: string) => execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const psqlAs = (user: string, sql: string) =>
  psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
const applyFile = () => execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: `${readFileSync("supabase/migrations/20261203001800_lesson_ai_example.sql", "utf8")}\nnotify pgrst, 'reload schema';` });
const client = (claims: Record<string, string>) => new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;

let server: SupabaseClient<Database>;
let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let apply: typeof import("@/lib/self-mastery/ingestion/stage-apply");
let store: typeof import("@/lib/self-mastery/ingestion/idea-example-store");
const book = randomUUID();
const lesson = randomUUID();
const cards = (example?: string) => [{ promptType: "free_recall" as const, prompt: "What is it about?", answer: "a", ...(example ? { ideaExample: example } : {}) }];
const kept = () => psql(`select coalesce(ai_example, '-') from public.lessons where id = '${lesson}'`);
const cardCount = () => Number(psql(`select count(*) from public.cards where lesson_id = '${lesson}'`));
const write = (example?: string) => apply.applyGeneratedCards(server, { userId: A, bookId: book, lessonId: lesson, cards: cards(example) });

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@example18.test'), ('${B}', 'b@example18.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  const [section, chunk] = [randomUUID(), randomUUID()];
  psqlAs(A, `insert into public.books (id, title, status) values ('${book}', 'B', 'processing');
    insert into public.book_sections (id, book_id, title) values ('${section}', '${book}', 'S');
    insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${section}', 't');
    insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('${lesson}', '${book}', '${section}', '${chunk}', 'L', 'q')`);
  server = client({ role: "service_role" });
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  apply = await import("@/lib/self-mastery/ingestion/stage-apply");
  store = await import("@/lib/self-mastery/ingestion/idea-example-store");
});
afterAll(() => {
  if (!CONTAINER) return;
  applyFile();
  psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("an idea's example", () => {
  it("before the database file: the cards are written as ever, nothing is kept and nothing is shown", async () => {
    psql("alter table public.lessons drop column ai_example; notify pgrst, 'reload schema';");
    await write("A baker writes it down.");
    expect(cardCount()).toBe(1);
    expect((await store.loadIdeaExamples(dbA as never, A, book)).size).toBe(0);
    applyFile();
    applyFile();
    expect(kept()).toBe("-");
    // writes are checked against PostgREST's own picture of the tables, which it reads anew a moment after it is told to (a read works sooner)
    await expect.poll(async () => (await server.from("lessons").update({ ai_example: null }).eq("id", lesson)).error, { timeout: 15_000 }).toBeNull();
  });
  it("kept with the idea when its cards are written; a second writing never overwrites it", async () => {
    await write("A baker writes it down.");
    await write("Something else entirely.");
    expect(kept()).toBe("A baker writes it down.");
    expect(cardCount()).toBe(1);
  });
  it("its owner reads it; nobody else does, nor changes it", async () => {
    expect([...(await store.loadIdeaExamples(dbA as never, A, book)).values()]).toEqual(["A baker writes it down."]);
    expect((await store.loadIdeaExamples(dbB as never, A, book)).size).toBe(0);
    await store.saveIdeaExample(dbB as never, A, lesson, "Mine now.");
    await dbB.from("lessons").update({ ai_example: "Mine now." }).eq("id", lesson);
    expect(kept()).toBe("A baker writes it down.");
  });
  it("without an example the cards stand and the column stays empty", async () => {
    psql(`update public.lessons set ai_example = null where id = '${lesson}'`);
    await write();
    expect(kept()).toBe("-");
    expect(cardCount()).toBe(1);
  });
});
