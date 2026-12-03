// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIMENSIONS } from "@/lib/ai/embeddings";
import { IDEA_VECTOR_SIZE, storableVector } from "../idea-vector";
import { MAX_LESSONS, PAGE_SIZE, fetchConceptMap, parseVector } from "../fetch-concepts";

type Call = [string, unknown[]];
/** A stand-in for the query builder: records every call per query; `answer` gives each query's result. */
function fakeClient(answer: (table: string, calls: Call[]) => { data: unknown; error: unknown }) {
  const queries: { table: string; calls: Call[] }[] = [];
  const from = vi.fn((table: string) => {
    const q = { table, calls: [] as Call[] };
    queries.push(q);
    const builder: Record<string, unknown> = {};
    for (const name of ["select", "eq", "not", "is", "in", "order", "range", "like"]) {
      builder[name] = (...args: unknown[]) => {
        q.calls.push([name, args]);
        return builder;
      };
    }
    builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(answer(table, q.calls)).then(resolve);
    return builder;
  });
  return { client: { from } as never, queries };
}
const row = (id: string, book: string, extra: Record<string, unknown> = {}) => ({
  id, book_id: book, title: `Title ${id}`, core_claim: `Claim ${id}`, mechanism: "m", provenance_quote: "q", page_ref: 3, rank: 0, embedding: null, embedding_model: null, ...extra,
});
const BOOKS = [{ id: "b1", title: "One" }, { id: "b2", title: "Two" }];
const rangeOf = (calls: Call[]) => calls.find(([n]) => n === "range")![1] as [number, number];

describe("fetching the concept map", () => {
  const timed = (chunks: { data: unknown; error: unknown }) =>
    fakeClient((table) => (table === "source_chunks" ? chunks : { data: table === "books" ? BOOKS : [row("l1", "b1", { page_ref: null, source_chunk_id: "k1", provenance_quote: "come back" })], error: null }));
  it("a quote from a transcript says when it is said; only own passages without a page are read", async () => {
    const { client, queries } = timed({ data: [{ id: "k1", text: "[0:05] hello [2:05] come back [3:00] end" }], error: null });
    const map = await fetchConceptMap(client, "u1");
    expect(map.concepts[0]!.sources[0]!.time).toBe("2:05");
    const read = queries.find((q) => q.table === "source_chunks")!;
    expect(read.calls).toContainEqual(["eq", ["user_id", "u1"]]);
    expect(read.calls).toContainEqual(["in", ["id", ["k1"]]]);
  });
  it("when those passages can't be read the map stands, without times", async () => {
    const { client } = timed({ data: null, error: new Error("down") });
    const map = await fetchConceptMap(client, "u1");
    expect(map.concepts[0]!.sources[0]).toMatchObject({ quote: "come back", time: null });
  });
  it("asks only for this person's ready, visible books and their active, selected lessons of those books", async () => {
    const { client, queries } = fakeClient((table) => ({ data: table === "books" ? BOOKS : [row("l1", "b1")], error: null }));
    await fetchConceptMap(client, "user-1");
    const [books, lessons] = queries;
    expect(books!.calls).toContainEqual(["eq", ["user_id", "user-1"]]);
    expect(books!.calls).toContainEqual(["eq", ["status", "ready"]]);
    expect(books!.calls).toContainEqual(["is", ["deleted_at", null]]);
    expect(lessons!.calls).toContainEqual(["eq", ["user_id", "user-1"]]);
    expect(lessons!.calls).toContainEqual(["eq", ["status", "active"]]);
    expect(lessons!.calls).toContainEqual(["not", ["rank", "is", null]]);
    expect(lessons!.calls).toContainEqual(["in", ["book_id", ["b1", "b2"]]]);
  });
  it("no books: nothing else is asked", async () => {
    const { client, queries } = fakeClient(() => ({ data: [], error: null }));
    expect(await fetchConceptMap(client, "u")).toEqual({ concepts: [], matchingAvailable: true, bookCount: 0, lessonCount: 0, withVector: 0, truncated: false });
    expect(queries).toHaveLength(1);
  });
  it("vectors are asked for only when there is more than one book", async () => {
    for (const [books, wants] of [[BOOKS.slice(0, 1), false], [BOOKS, true]] as const) {
      const { client, queries } = fakeClient((table) => ({ data: table === "books" ? books : [], error: null }));
      await fetchConceptMap(client, "u");
      expect(String(queries[1]!.calls[0]![1][0]).includes("embedding"), `${books.length} books`).toBe(wants);
    }
  });
  it("reads page by page until a short page, and counts books, lessons and vectors", async () => {
    const all = Array.from({ length: PAGE_SIZE + 2 }, (_, i) => row(`l${i}`, i % 2 ? "b1" : "b2", { rank: i, embedding: i === 0 ? "[1,2]" : null, embedding_model: i === 0 ? "openai:m" : null }));
    const { client, queries } = fakeClient((table, calls) => {
      if (table === "books") return { data: BOOKS, error: null };
      const [from, to] = rangeOf(calls);
      return { data: all.slice(from, to + 1), error: null };
    });
    const map = await fetchConceptMap(client, "u");
    expect(queries.filter((q) => q.table === "lessons").map((q) => rangeOf(q.calls))).toEqual([[0, PAGE_SIZE - 1], [PAGE_SIZE, 2 * PAGE_SIZE - 1]]);
    expect(map).toMatchObject({ bookCount: 2, lessonCount: PAGE_SIZE + 2, withVector: 1, truncated: false });
  });
  it("stops at the limit and says the map is cut short", async () => {
    const { client, queries } = fakeClient((table, calls) => {
      if (table === "books") return { data: BOOKS.slice(0, 1), error: null };
      const [from] = rangeOf(calls);
      return { data: Array.from({ length: PAGE_SIZE }, (_, i) => row(`l${from + i}`, "b1", { rank: from + i })), error: null };
    });
    const map = await fetchConceptMap(client, "u");
    expect(map.truncated).toBe(true);
    expect(map.lessonCount).toBe(MAX_LESSONS);
    expect(queries.filter((q) => q.table === "lessons")).toHaveLength(MAX_LESSONS / PAGE_SIZE);
  });
  it("the sentence is the core claim, else why it works, else nothing; a lesson of a book not in the list is dropped", async () => {
    const { client } = fakeClient((table) => ({
      data: table === "books" ? BOOKS.slice(0, 1) : [row("l1", "b1"), row("l2", "b1", { core_claim: "  ", mechanism: "Because.", rank: 1 }), row("l3", "b1", { core_claim: null, mechanism: null, rank: 2 }), row("l4", "elsewhere")],
      error: null,
    }));
    const map = await fetchConceptMap(client, "u");
    expect(map.concepts.map((c) => c.sentence)).toEqual(["Claim l1", "Because.", ""]);
  });
  it("throws the database error from either read", async () => {
    for (const failing of ["books", "lessons"]) {
      const { client } = fakeClient((table) => (table === failing ? { data: null, error: new Error(`boom ${table}`) } : { data: BOOKS, error: null }));
      await expect(fetchConceptMap(client, "u")).rejects.toThrow(`boom ${failing}`);
    }
  });
});

describe("vectors", () => {
  it("reads the database's text form or a list, and nothing else", () => {
    expect(parseVector("[1,2.5]")).toEqual([1, 2.5]);
    expect(parseVector([1, 2])).toEqual([1, 2]);
    for (const bad of [null, undefined, "", "x", "{}", "[]", '["1"]', 5, [1, Number.NaN]]) expect(parseVector(bad), String(bad)).toBeNull();
  });
  it("only a vector the column accepts is stored: the right size, all numbers", () => {
    expect(IDEA_VECTOR_SIZE).toBe(EMBEDDING_DIMENSIONS);
    const good = Array.from({ length: IDEA_VECTOR_SIZE }, (_, i) => i / 1000);
    expect(parseVector(storableVector(good))).toEqual(good);
    expect(storableVector(good.slice(1))).toBeNull();
    expect(storableVector([...good.slice(1), Number.POSITIVE_INFINITY])).toBeNull();
    expect(storableVector([])).toBeNull();
    expect(storableVector(undefined)).toBeNull();
  });
});

describe("the AI rankings on the concept map", () => {
  const lessons = [row("l1", "b1", { rank: 0 }), row("l2", "b1", { rank: 1 })];
  const answer = (ranking: { data: unknown; error: unknown }, importance: { data: unknown; error: unknown }) => (table: string) =>
    table === "books" ? { data: BOOKS.slice(0, 1), error: null } : table === "book_rankings" ? ranking : table === "lesson_importance" ? importance : { data: lessons, error: null };

  it("a saved ranking decides which ideas are core", async () => {
    const { client } = fakeClient(answer({ data: [{ book_id: "b1" }], error: null }, { data: [{ lesson_id: "l2", tier: "core" }, { lesson_id: "l1", tier: "nice" }], error: null }));
    const map = await fetchConceptMap(client, "u");
    expect(map.concepts.map((c) => [c.id, c.core])).toEqual([["l2", true], ["l1", false]]);
    expect(map.rankingsFailed).toBeUndefined();
  });
  it("rankings that can't be read: the map still stands, by the lists, and says so", async () => {
    const { client } = fakeClient(answer({ data: null, error: { message: "down" } }, { data: [], error: null }));
    const map = await fetchConceptMap(client, "u");
    expect(map.rankingsFailed).toBe(true);
    expect(map.concepts.map((c) => [c.id, c.core])).toEqual([["l1", true], ["l2", false]]);
  });
  it("without the database file nothing is said and nothing changes", async () => {
    const { client } = fakeClient(answer({ data: null, error: { code: "PGRST205" } }, { data: [], error: null }));
    const map = await fetchConceptMap(client, "u");
    expect(map.rankingsFailed).toBeUndefined();
    expect(map.concepts.map((c) => c.id)).toEqual(["l1", "l2"]);
  });
});
