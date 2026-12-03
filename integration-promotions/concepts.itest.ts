/**
 * The concept map (card F3) on a local throwaway database, as TWO different people (scripts/test-promotions.sh).
 *
 * REAL: the database (row rules, the vector column), PostgREST, the map's own fetch and grouping code called with each person's own database client, and the
 * book pipeline's merging step writing the vectors. FAKE: only the embeddings provider (no AI call).
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const SIZE = 384;
const unit = (at: number) => Array.from({ length: SIZE }, (_, i) => (i === at ? 1 : 0));
// who is signed in, for the book page's own reading code
const signedIn = vi.hoisted(() => ({ client: null as unknown, id: "" }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: async () => ({ supabase: signedIn.client, userId: signedIn.id }) }));
vi.mock("@/lib/ai/embeddings", () => ({
  getUserEmbeddings: async (_s: unknown, _u: unknown, texts: string[]) => ({ status: "ok", provider: "openai", embeddings: texts.map((t) => unit(t.length % SIZE)) }),
  embeddingModelTag: (provider: string) => `${provider}:text-embedding-3-small`,
}));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-3333-0000-0000-00000000000a";
const B = "bbbbbbbb-3333-0000-0000-00000000000b";
const id = (who: "a" | "b", k: number) => `${k.toString(16).padStart(8, "0")}-3333-4000-8000-0000000000${who}1`;

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
}
function psqlAs(user: string, sql: string): string {
  return psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
}
const client = (claims: Record<string, string>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;
const asPerson = (user: string) => client({ sub: user, role: "authenticated" });

let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let concepts: typeof import("@/lib/self-mastery/concepts/fetch-concepts");

const SPACE = ["Space your practice", "Spreading study sessions over days beats cramming them into one."];
const SPACED = ["Spaced practice beats cramming", "Study spread across several days is remembered better than one cramming session."];
// few shared words: only vectors can join these
const NAME = ["Name feelings", "Say the emotion you notice and the person calms."];
const LABEL = ["Label it", "Putting words on a feeling you notice lowers its force."];

/** One person's library: two ready books, a hidden one, one still processing. */
function seed(user: string, who: "a" | "b") {
  const books = { one: id(who, 1), two: id(who, 2), hidden: id(who, 3), processing: id(who, 4) };
  psqlAs(user, `insert into public.books (id, title, status) values ('${books.one}', 'One ${who}', 'ready'), ('${books.two}', 'Two ${who}', 'ready'), ('${books.hidden}', 'Hidden ${who}', 'ready'), ('${books.processing}', 'Processing ${who}', 'processing')`);
  const lessons: [k: number, book: string, title: string, claim: string][] = [
    [10, books.one, `${SPACE[0]}`, `${SPACE[1]} ${who}mark`],
    [11, books.two, `${SPACED[0]}`, `${SPACED[1]} ${who}mark`],
    [12, books.one, `${NAME[0]}`, `${NAME[1]}`],
    [13, books.two, `${LABEL[0]}`, `${LABEL[1]}`],
    [14, books.one, `Cardless ${who}`, "zq1 zq2 zq3"],
    [15, books.one, `Unselected ${who}`, "zr1 zr2 zr3"],
    [16, books.hidden, `Hidden idea ${who}`, `${SPACE[1]}`],
    [17, books.processing, `Processing idea ${who}`, `${SPACE[1]}`],
  ];
  for (const [k, book, title, claim] of lessons) {
    const sec = id(who, 100 + k);
    const chunk = id(who, 200 + k);
    // as the person (a trigger takes the owner from the caller)
    psqlAs(user, `insert into public.book_sections (id, book_id, title) values ('${sec}', '${book}', 'S');
      insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${sec}', 't');
      insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, provenance_quote) values ('${id(who, k)}', '${book}', '${sec}', '${chunk}', '${title}', '${claim}', 'quote ${who} ${k}')`);
  }
  psql(`update public.lessons set rank = 0 where id in (${[10, 11, 16, 17].map((k) => `'${id(who, k)}'`).join(",")})`);
  psql(`update public.lessons set rank = 1 where id in ('${id(who, 12)}', '${id(who, 13)}')`);
  psql(`update public.lessons set rank = 2, status = 'archived' where id = '${id(who, 14)}'`);
  psql(`update public.books set deleted_at = now() where id = '${books.hidden}'`);
  return books;
}
const setVector = (lessonId: string, model: string) =>
  psql(`update public.lessons set embedding = ('[' || array_to_string(array(select case when g = 1 then 1 else 0 end from generate_series(1, ${SIZE}) g), ',') || ']')::vector, embedding_model = '${model}' where id = '${lessonId}'`);

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-promotions.sh").not.toBe("");
  concepts = await import("@/lib/self-mastery/concepts/fetch-concepts");
  psql(`insert into auth.users (id, aud, role, email) values ('${A}', 'authenticated', 'authenticated', 'ka@test.invalid'), ('${B}', 'authenticated', 'authenticated', 'kb@test.invalid')`);
  seed(A, "a");
  seed(B, "b");
  dbA = asPerson(A);
  dbB = asPerson(B);
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

const shape = (map: Awaited<ReturnType<typeof concepts.fetchConceptMap>>) => map.concepts.map((c) => c.sources.map((s) => s.title).sort().join(" + ")).sort();

describe("the concept map of one person, as two people", () => {
  it("A: only A's active, selected lessons of ready, visible books; the shared idea once, the differently worded one twice (no vectors yet)", async () => {
    const map = await concepts.fetchConceptMap(dbA, A);
    expect(shape(map)).toEqual([LABEL[0], NAME[0], `${SPACE[0]} + ${SPACED[0]}`].sort());
    expect(map).toMatchObject({ bookCount: 2, lessonCount: 4, withVector: 0, truncated: false });
    expect(JSON.stringify(map)).not.toMatch(/bmark|quote b|Cardless|Unselected|Hidden|Processing/);
  });
  it("B sees only B's", async () => {
    const map = await concepts.fetchConceptMap(dbB, B);
    expect(map.lessonCount).toBe(4);
    expect(JSON.stringify(map)).not.toMatch(/amark|quote a/);
  });
  it("asking for B's id with A's own client gives nothing of B's (the row rules decide, not the id)", async () => {
    const map = await concepts.fetchConceptMap(dbA, B);
    expect(map).toMatchObject({ lessonCount: 0, concepts: [] });
  });
  it("stored vectors of one model join the differently worded idea; of two models they do not", async () => {
    setVector(id("a", 12), "openai:text-embedding-3-small");
    setVector(id("a", 13), "google:gemini-embedding-001");
    expect((await concepts.fetchConceptMap(dbA, A)).concepts).toHaveLength(3);
    setVector(id("a", 13), "openai:text-embedding-3-small");
    const map = await concepts.fetchConceptMap(dbA, A);
    expect(shape(map)).toEqual([`${LABEL[0]} + ${NAME[0]}`, `${SPACE[0]} + ${SPACED[0]}`].sort());
    expect(map.withVector).toBe(2);
    expect(map.concepts.find((c) => c.sources.some((s) => s.title === NAME[0]))!.joinedBy).toBe("meaning");
    // B has the same wording and no vectors: unchanged by A's
    expect((await concepts.fetchConceptMap(dbB, B)).concepts).toHaveLength(3);
  });
  it("a hidden book leaves the map at once", async () => {
    psql(`update public.books set deleted_at = now() where id = '${id("b", 2)}'`);
    const map = await concepts.fetchConceptMap(dbB, B);
    expect(map).toMatchObject({ bookCount: 1, lessonCount: 2 });
    psql(`update public.books set deleted_at = null where id = '${id("b", 2)}'`);
  });
  it("the merging step of book processing stores each ranked lesson's claim vector on the real column, and the map reads it back", async () => {
    psql(`update public.lessons set status = 'archived', rank = null, embedding = null, embedding_model = null where book_id = '${id("b", 4)}'`);
    const { STAGE_HANDLERS } = await import("@/lib/self-mastery/ingestion/worker-stages");
    await STAGE_HANDLERS.merging!({ job: { id: id("b", 900), book_id: id("b", 4), user_id: B, cursor_chunk_index: 0 } as never, supabase: client({ role: "service_role" }) as never });
    expect(psql(`select embedding_model || ' ' || vector_dims(embedding) || ' ' || rank from public.lessons where book_id = '${id("b", 4)}'`)).toBe("openai:text-embedding-3-small 384 0");
    psql(`update public.books set status = 'ready' where id = '${id("b", 4)}'; update public.lessons set status = 'active' where book_id = '${id("b", 4)}'`);
    const map = await concepts.fetchConceptMap(dbB, B);
    expect(map.withVector).toBe(1);
    expect(JSON.stringify(map)).toMatch(/Processing idea b/);
  });
});

describe("what the concept map says about a lesson's number", () => {
  it("the number is the lesson's place on its book's own page, and no line claims a place in the book", async () => {
    const book = id("a", 5);
    psqlAs(A, `insert into public.books (id, title, status) values ('${book}', 'Backwards', 'ready')`);
    // the stored order runs against the pages: the lesson from page 30 is first on the list
    for (const [k, rank, page, words] of [[50, 2, 1, "qa1 qb1 qc1"], [51, 0, 30, "qa2 qb2 qc2"], [52, 1, 12, "qa3 qb3 qc3"]] as const) {
      psqlAs(A, `insert into public.book_sections (id, book_id, title) values ('${id("a", 100 + k)}', '${book}', 'S');
        insert into public.source_chunks (id, book_id, section_id, text) values ('${id("a", 200 + k)}', '${book}', '${id("a", 100 + k)}', 't');
        insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, provenance_quote) values ('${id("a", k)}', '${book}', '${id("a", 100 + k)}', '${id("a", 200 + k)}', '${words}', '${words} claim${k}', 'quote')`);
      psql(`update public.lessons set rank = ${rank}, page_ref = ${page} where id = '${id("a", k)}'`);
    }
    signedIn.client = dbA;
    signedIn.id = A;
    const { getBookDetail } = await import("@/lib/self-mastery/get-book-detail");
    const onPage = (await getBookDetail(book))!.lessons.map((l) => l.id);
    expect(onPage).toEqual([51, 52, 50].map((k) => id("a", k)));
    const mine = (await concepts.fetchConceptMap(dbA, A)).concepts.filter((c) => c.sources.some((x) => x.bookId === book));
    expect(mine).toHaveLength(3);
    for (const concept of mine) {
      const said = /\(?number (\d+) of (\d+)\b/.exec(concept.why);
      expect(concept.why).toContain("the lesson list of Backwards");
      expect(concept.why).not.toMatch(/front|of its book|in the book|picked/i);
      expect([onPage[Number(said![1]) - 1], Number(said![2])]).toEqual([concept.sources[0]!.lessonId, onPage.length]);
    }
    psql(`delete from public.books where id = '${book}'`);
  });
});

describe("a quote from a transcript, on the real tables", () => {
  it("the map says when it is said; the other person's map gets nothing of it", async () => {
    const book = id("a", 1);
    psqlAs(A, `insert into public.book_sections (id, book_id, title) values ('${id("a", 300)}', '${book}', 'Talk')`);
    psqlAs(A, `insert into public.source_chunks (id, book_id, section_id, text) values ('${id("a", 301)}', '${book}', '${id("a", 300)}', '[0:05] Hello there. [2:05] Walk after lunch. [3:00] End.')`);
    psqlAs(A, `insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, provenance_quote) values ('${id("a", 302)}', '${book}', '${id("a", 300)}', '${id("a", 301)}', 'Walk after lunch', 'Walking helps.', 'Walk after lunch.')`);
    psql(`update public.lessons set rank = 90 where id = '${id("a", 302)}'`);
    const mine = (await concepts.fetchConceptMap(dbA, A)).concepts.flatMap((c) => c.sources).find((x) => x.lessonId === id("a", 302));
    expect(mine).toMatchObject({ page: null, time: "2:05" });
    expect(JSON.stringify(await concepts.fetchConceptMap(dbB, B))).not.toContain("Walk after lunch");
    psql(`delete from public.lessons where id = '${id("a", 302)}'`);
  });
});

describe("saved matches (database file 20261203000100), as two people", () => {
  let matches: typeof import("@/lib/self-mastery/concepts/matches");
  let cA: SupabaseClient<Database>; // a connector session of A
  let anon: SupabaseClient<Database>;
  const a1 = id("a", 12), a2 = id("a", 13), b1 = id("b", 12), b2 = id("b", 13);
  const rows = (user: string) => Number(psql(`select count(*) from public.concept_matches where user_id = '${user}'`));
  const row = (user: string, x: string, y: string, same = true, by = "ai") =>
    ({ user_id: user, lesson_a: x < y ? x : y, lesson_b: x < y ? y : x, same, decided_by: by });
  beforeAll(async () => {
    matches = await import("@/lib/self-mastery/concepts/matches");
    cA = client({ sub: A, role: "authenticated", ulm_connector: "true" });
    anon = client({ role: "anon" });
    psql(`delete from public.concept_matches`);
    psql(`update public.lessons set embedding = null, embedding_model = null where user_id = '${A}'`);
  });

  it("the AI's answer is saved by the person and the map joins the two, marked as an AI match", async () => {
    expect((await concepts.fetchConceptMap(dbA, A)).concepts).toHaveLength(3);
    await matches.saveAiVerdicts(dbA, A, null, [{ a: a2, b: a1, same: true }]);
    const map = await concepts.fetchConceptMap(dbA, A);
    expect(map.matchingAvailable).toBe(true);
    expect(map.concepts).toHaveLength(2);
    expect(map.concepts.find((c) => c.sources.some((s) => s.lessonId === a1))!.joinedBy).toBe("ai");
    expect((await concepts.fetchConceptMap(dbB, B)).concepts.length).toBeGreaterThanOrEqual(3);
  });
  it("the person's 'not the same' replaces it, and a later AI answer does not bring it back", async () => {
    await matches.savePersonSplit(dbA, A, [[a1, a2]]);
    await matches.saveAiVerdicts(dbA, A, null, [{ a: a1, b: a2, same: true }]);
    expect(psql(`select same::text || ' ' || decided_by from public.concept_matches where user_id = '${A}'`)).toBe("false person");
    expect((await concepts.fetchConceptMap(dbA, A)).concepts).toHaveLength(3);
  });
  it("another person can neither read, change nor remove them", async () => {
    expect((await dbB.from("concept_matches").select("*")).data).toEqual([]);
    await dbB.from("concept_matches").update({ same: true }).eq("user_id", A);
    await dbB.from("concept_matches").delete().eq("user_id", A);
    expect(psql(`select same::text from public.concept_matches where user_id = '${A}'`)).toBe("false");
    expect((await matches.loadVerdicts(dbB, A)).verdicts.size).toBe(0);
  });
  it("nobody can write a row for another person, or with another person's lesson (not even the server key)", async () => {
    expect((await dbB.from("concept_matches").insert(row(A, a1, id("a", 10)))).error).not.toBeNull(); // as A
    expect((await dbB.from("concept_matches").insert(row(B, a1, b1))).error).not.toBeNull(); // with A's lesson
    expect((await dbB.from("concept_matches").insert(row(B, b1, a2))).error).not.toBeNull();
    await expect(matches.savePersonSplit(dbB, B, [[b1, a1]])).rejects.toBeTruthy();
    expect((await client({ role: "service_role" }).from("concept_matches").insert(row(B, a1, b1))).error?.code).toBe("23503");
    expect(rows(B)).toBe(0);
    expect(rows(A)).toBe(1);
  });
  it("a connector session cannot add, change or remove them", async () => {
    expect((await cA.from("concept_matches").insert(row(A, a1, id("a", 10)))).error?.code).toBe("42501");
    await cA.from("concept_matches").update({ same: true }).eq("user_id", A);
    await cA.from("concept_matches").delete().eq("user_id", A);
    expect(psql(`select count(*) || ' ' || bool_or(same)::text from public.concept_matches where user_id = '${A}'`)).toBe("1 false");
  });
  it("signed out: no reading, no writing", async () => {
    expect((await anon.from("concept_matches").select("*")).error?.code).toBe("42501");
    expect((await anon.from("concept_matches").insert(row(A, a1, id("a", 10)))).error?.code).toBe("42501");
    expect((await anon.from("concept_matches").delete().eq("user_id", A)).error?.code).toBe("42501");
    expect(rows(A)).toBe(1);
  });
  it("refuses the pair the wrong way round, a lesson with itself, and an unknown decider", async () => {
    for (const bad of [{ ...row(A, a1, id("a", 10)), lesson_a: a1, lesson_b: id("a", 10) }, { ...row(A, a1, a1) }, { ...row(A, a1, id("a", 10)), lesson_a: id("a", 10), lesson_b: a1, decided_by: "robot" }]) {
      expect((await dbA.from("concept_matches").insert(bad)).error?.code, JSON.stringify(bad)).toBe("23514");
    }
  });
  it("a row goes with either of its lessons", async () => {
    await matches.saveAiVerdicts(dbB, B, null, [{ a: b1, b: b2, same: true }, { a: id("b", 10), b: id("b", 11), same: true }]);
    expect(rows(B)).toBe(2);
    psql(`delete from public.lessons where id = '${b2}'`);
    expect(rows(B)).toBe(1);
    psql(`delete from public.lessons where id = '${id("b", 10)}'`);
    expect(rows(B)).toBe(0);
  });
  it("rows go when the account is purged", async () => {
    expect(rows(A)).toBe(1);
    psql(`select public.purge_user_data('${A}'::uuid)`);
    expect(rows(A)).toBe(0);
  });
});
