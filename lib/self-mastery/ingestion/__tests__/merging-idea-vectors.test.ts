// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Card F3: the merging stage keeps the vectors it already makes of each lesson's claim (the concept map compares books with them). */
const getUserEmbeddings = vi.fn();
vi.mock("@/lib/ai/embeddings", () => ({
  getUserEmbeddings: (...args: unknown[]) => getUserEmbeddings(...args),
  embeddingModelTag: (provider: string) => `${provider}:model`,
}));

const SIZE = 384;
const unit = (at: number) => Array.from({ length: SIZE }, (_, i) => (i === at ? 1 : 0));
const lesson = (id: string, claim: string) => ({ id, title: claim, core_claim: claim, mechanism: "because reasons", action_template: "try this", evidence_strength: "single_study", provenance_quote: `quote ${id}`, page_ref: 1, source_chunk_id: "chunk-1" });

function fakeDb(lessons: ReturnType<typeof lesson>[]) {
  const writes: { id: string; values: Record<string, unknown> }[] = [];
  const supabase = {
    from(table: string) {
      if (table === "books") return { select: () => ({ eq: () => ({ single: async () => ({ data: { page_count: 80 }, error: null }) }) }) };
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
