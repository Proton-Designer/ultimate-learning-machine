// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Card F3: the merging stage keeps the vectors it already makes of each lesson's claim (the concept map compares books with them). */
const getUserEmbeddings = vi.fn();
vi.mock("@/lib/ai/embeddings", () => ({
  getUserEmbeddings: (...args: unknown[]) => getUserEmbeddings(...args),
  embeddingModelTag: (provider: string) => `${provider}:model`,
}));

const { MERGE_EMBEDDING_BUDGET_MS } = await import("../worker-stages");

const SIZE = 384;
const unit = (at: number) => Array.from({ length: SIZE }, (_, i) => (i === at ? 1 : 0));
const lesson = (id: string, claim: string) => ({ id, title: claim, core_claim: claim, mechanism: "because reasons", action_template: "try this", evidence_strength: "single_study", provenance_quote: `quote ${id}`, page_ref: 1, source_chunk_id: "chunk-1" });

function fakeDb(lessons: ReturnType<typeof lesson>[], pages = 80) {
  const writes: { id: string; values: Record<string, unknown> }[] = [];
  const supabase = {
    from(table: string) {
      if (table === "books") return { select: () => ({ eq: () => ({ single: async () => ({ data: { page_count: pages }, error: null }) }) }) };
      return {
        update(values: Record<string, unknown>) {
          const b = {
            eq(col: string, value: unknown) {
              if (col === "id") writes.push({ id: value as string, values });
              return b;
            },
            then(resolve: (v: { error: null }) => void) {
              resolve({ error: null });
            },
          };
          return b;
        },
        select: () => ({ eq: () => ({ eq: async () => ({ data: lessons, error: null }) }) }),
      };
    },
  };
  return { supabase, writes };
}
async function merge(db: ReturnType<typeof fakeDb>) {
  const { STAGE_HANDLERS } = await import("../worker-stages");
  return STAGE_HANDLERS.merging!({ job: { id: "j", book_id: "b", user_id: "owner", cursor_chunk_index: 0 } as never, supabase: db.supabase as never });
}

beforeEach(() => {
  getUserEmbeddings.mockReset(); // braces on purpose: a returned mock would be run as the cleanup
});

describe("merging keeps each ranked lesson's claim vector", () => {
  it("writes it with the rank, with the model it came from, one embeddings call as before", async () => {
    getUserEmbeddings.mockImplementation(async (_s: unknown, _u: unknown, texts: string[]) => ({ status: "ok", provider: "google", embeddings: texts.map((t) => unit(t.endsWith("two") ? 1 : 0)) }));
    const db = fakeDb([lesson("l1", "Claim one"), lesson("l2", "Claim two")]);
    await merge(db);
    expect(getUserEmbeddings).toHaveBeenCalledTimes(1);
    const byId = new Map(db.writes.map((w) => [w.id, w.values]));
    expect(db.writes).toHaveLength(2);
    expect(byId.get("l1")).toMatchObject({ embedding_model: "google:model", embedding: `[${unit(0).join(",")}]` });
    expect(byId.get("l2")).toMatchObject({ embedding_model: "google:model", embedding: `[${unit(1).join(",")}]` });
    expect([byId.get("l1")!.rank, byId.get("l2")!.rank].sort()).toEqual([0, 1]);
  });
  it.each([
    ["no key", { status: "no_key" }],
    ["a provider problem", { status: "unavailable", message: "x" }],
  ])("%s: only the rank is written", async (_label, answer) => {
    getUserEmbeddings.mockResolvedValue(answer);
    const db = fakeDb([lesson("l1", "Claim one"), lesson("l2", "Claim two")]);
    await merge(db);
    expect(db.writes.map((w) => Object.keys(w.values))).toEqual([["rank"], ["rank"]]);
  });
  it.each([
    ["too large for the database's numbers", 1e39],
    ["not a number", Number.NaN],
  ])("a vector with a value %s is not written, the other lesson keeps its own", async (_label, bad) => {
    getUserEmbeddings.mockImplementation(async (_s: unknown, _u: unknown, texts: string[]) => ({ status: "ok", provider: "openai", embeddings: texts.map((_, i) => (i === 0 ? unit(0).map((n) => (n ? bad : n)) : unit(1))) }));
    const db = fakeDb([lesson("l1", "Claim one"), lesson("l2", "Claim two")]);
    await merge(db);
    const byId = new Map(db.writes.map((w) => [w.id, w.values]));
    expect(Object.keys(byId.get("l1")!)).toEqual(["rank"]);
    expect(byId.get("l2")).toHaveProperty("embedding");
  });
  it("a vector of the wrong size is not written (the column would refuse it and the book would fail)", async () => {
    getUserEmbeddings.mockImplementation(async (_s: unknown, _u: unknown, texts: string[]) => ({ status: "ok", provider: "openai", embeddings: texts.map((_, i) => (i === 0 ? [1, 0] : unit(1))) }));
    const db = fakeDb([lesson("l1", "Claim one"), lesson("l2", "Claim two")]);
    await merge(db);
    const byId = new Map(db.writes.map((w) => [w.id, w.values]));
    expect(Object.keys(byId.get("l1")!)).toEqual(["rank"]);
    expect(byId.get("l2")).toHaveProperty("embedding");
  });
  it("an empty claim gets no vector", async () => {
    getUserEmbeddings.mockImplementation(async (_s: unknown, _u: unknown, texts: string[]) => ({ status: "ok", provider: "openai", embeddings: texts.map((t) => unit(t ? 1 : 0)) })); // far apart, or the pipeline would merge the two
    const db = fakeDb([lesson("l1", ""), lesson("l2", "Claim two")]);
    await merge(db);
    const byId = new Map(db.writes.map((w) => [w.id, w.values]));
    expect(Object.keys(byId.get("l1")!)).toEqual(["rank"]);
    expect(byId.get("l2")).toHaveProperty("embedding");
  });
});

describe("merging asks for claim vectors in small groups", () => {
  const PAGES = 480; // room for 60 lessons, so only a repeat drops one
  const many = (n: number) => Array.from({ length: n }, (_, i) => lesson(`l${i}`, `Claim number ${i}`));
  const own = (text: string) => unit(Number(text.split(" ").pop()));
  const answer = (texts: string[], provider = "openai") => ({ status: "ok", provider, embeddings: texts.map(own) });
  const askedSizes = () => getUserEmbeddings.mock.calls.map((c) => (c[2] as string[]).length);
  // twins: lessons 0 and 44 get the same vector, so one of them is dropped exactly when repeats are looked for
  const twins = (texts: string[], provider = "openai") => ({ status: "ok", provider, embeddings: texts.map((t) => (t.endsWith(" 44") ? unit(0) : own(t))) });

  it("20 at a time, and every lesson gets the vector of its own claim", async () => {
    getUserEmbeddings.mockImplementation(async (_s: unknown, _u: unknown, texts: string[]) => answer(texts));
    const db = fakeDb(many(45), PAGES);
    await merge(db);
    expect(askedSizes()).toEqual([20, 20, 5]);
    expect(db.writes).toHaveLength(45);
    for (const w of db.writes) expect(w.values.embedding).toBe(`[${unit(Number(w.id.slice(1))).join(",")}]`);
  });
  it("repeats are found across groups", async () => {
    getUserEmbeddings.mockImplementation(async (_s: unknown, _u: unknown, texts: string[]) => twins(texts));
    const db = fakeDb(many(45), PAGES);
    await merge(db);
    const kept = new Set(db.writes.map((w) => w.id));
    expect(db.writes).toHaveLength(44);
    expect([kept.has("l0"), kept.has("l44")].filter(Boolean)).toHaveLength(1);
  });
  it.each([
    ["fails", () => ({ status: "unavailable", message: "x" })],
    ["comes from another provider", (texts: string[]) => twins(texts, "google")],
  ])("a later group that %s: nothing further is asked, no repeats are dropped, earlier vectors are kept", async (_label, second) => {
    getUserEmbeddings.mockImplementation(async (_s: unknown, _u: unknown, texts: string[]) => (getUserEmbeddings.mock.calls.length === 2 ? second(texts) : twins(texts)));
    const db = fakeDb(many(55), PAGES);
    await merge(db);
    expect(askedSizes()).toEqual([20, 20]);
    const byId = new Map(db.writes.map((w) => [w.id, w.values]));
    expect(byId.get("l1")).toHaveProperty("embedding_model", "openai:model");
    expect(byId.get("l25")).toBeDefined();
    expect(byId.get("l25")).not.toHaveProperty("embedding");
    expect(db.writes).toHaveLength(55);
  });
  it("a short answer for one group does not move later vectors onto other claims", async () => {
    // lessons 30 and 44 are twins here: with vectors moved up, repeats would be looked for in the wrong lessons
    getUserEmbeddings.mockImplementation(async (_s: unknown, _u: unknown, texts: string[]) => {
      const full = { ...answer(texts), embeddings: texts.map((t) => (t.endsWith(" 44") ? unit(30) : own(t))) };
      return getUserEmbeddings.mock.calls.length === 1 ? { ...full, embeddings: full.embeddings.slice(0, 3) } : full;
    });
    const db = fakeDb(many(45), PAGES);
    await merge(db);
    const kept = new Set(db.writes.map((w) => w.id));
    expect(db.writes).toHaveLength(44);
    expect([kept.has("l30"), kept.has("l44")].filter(Boolean)).toHaveLength(1);
    for (const w of db.writes) {
      const i = Number(w.id.slice(1));
      if (i >= 3 && i < 20) expect(w.values).not.toHaveProperty("embedding");
      else if (i !== 44) expect(w.values.embedding).toBe(`[${unit(i).join(",")}]`);
    }
  });
  it("after the time budget no further group is asked and the book still gets its ranks", async () => {
    let clock = 0;
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    getUserEmbeddings.mockImplementation(async (_s: unknown, _u: unknown, texts: string[]) => {
      clock += MERGE_EMBEDDING_BUDGET_MS / 2;
      return answer(texts);
    });
    const db = fakeDb(many(55), PAGES);
    await merge(db);
    now.mockRestore();
    expect(askedSizes()).toEqual([20, 20]);
    expect(db.writes).toHaveLength(55);
    expect(db.writes.every((w) => typeof w.values.rank === "number")).toBe(true);
  });
});
