import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { searchLibrary } from "../semantic-search";

const getUserEmbeddingsMock = vi.fn();
vi.mock("@/lib/ai/embeddings", () => ({
  getUserEmbeddings: (...args: unknown[]) => getUserEmbeddingsMock(...args),
  embeddingModelTag: (provider: "openai" | "google") => `${provider}:${provider === "openai" ? "text-embedding-3-small" : "gemini-embedding-001"}`,
}));

type Call = { method: string; args: unknown[] };

function makeClient(opts: { textRows?: unknown[]; rpcRows?: unknown[]; rpcError?: unknown; textError?: unknown }) {
  const calls: Call[] = [];
  const from = vi.fn(() => {
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "is", "ilike", "or", "order", "limit"]) {
      chain[method] = vi.fn((...args: unknown[]) => {
        calls.push({ method, args });
        return chain;
      });
    }
    chain.then = (resolve: (v: { data: unknown; error: unknown }) => void) => resolve({ data: opts.textRows ?? [], error: opts.textError ?? null });
    return chain;
  });
  const rpc = vi.fn((fn: string, args: Record<string, unknown>) => {
    calls.push({ method: `rpc:${fn}`, args: [args] });
    return Promise.resolve({ data: opts.rpcRows ?? [], error: opts.rpcError ?? null });
  });
  return { client: { from, rpc } as unknown as SupabaseClient, calls };
}

describe("searchLibrary", () => {
  it("a query shorter than 2 chars is a no-op, no embedding call, no DB hit", async () => {
    const { client } = makeClient({});
    const result = await searchLibrary(client, "u1", " a ");
    expect(result).toEqual({ mode: "text", hits: [] });
    expect(getUserEmbeddingsMock).not.toHaveBeenCalled();
  });

  it("no_key -- falls back to a real ILIKE text search over source_chunks, scoped to this user", async () => {
    getUserEmbeddingsMock.mockResolvedValueOnce({ status: "no_key" });
    const { client, calls } = makeClient({
      textRows: [{ id: "c1", book_id: "b1", text: "a claim about habits", page_start: 12, page_end: 13, books: { title: "Atomic Habits" } }],
    });
    const result = await searchLibrary(client, "u1", "habits");
    expect(result.mode).toBe("text");
    if (result.mode !== "text") throw new Error("expected text mode");
    expect(result.hits).toEqual([
      { chunkId: "c1", bookId: "b1", bookTitle: "Atomic Habits", excerpt: "a claim about habits", pageStart: 12, pageEnd: 13, similarity: null },
    ]);
    expect(calls.some((c) => c.method === "eq" && c.args[0] === "user_id" && c.args[1] === "u1")).toBe(true);
    expect(calls.some((c) => c.method === "ilike" && c.args[0] === "text" && c.args[1] === "%habits%")).toBe(true);
  });

  it("no_key text fallback joins the book and leaves out a hidden (deleted) book: books!inner and deleted_at is null", async () => {
    getUserEmbeddingsMock.mockResolvedValueOnce({ status: "no_key" });
    const { client, calls } = makeClient({ textRows: [] });
    await searchLibrary(client, "u1", "habits");
    const select = calls.find((c) => c.method === "select")!.args[0] as string;
    expect(select).toContain("books!inner(");
    expect(select).toContain("deleted_at");
    expect(calls.some((c) => c.method === "is" && c.args[0] === "books.deleted_at" && c.args[1] === null)).toBe(true);
  });

  it("no_key text fallback escapes % _ \\ so they are literal, not wildcards", async () => {
    getUserEmbeddingsMock.mockResolvedValueOnce({ status: "no_key" });
    const { client, calls } = makeClient({ textRows: [] });
    await searchLibrary(client, "u1", "50%_off\\deal");
    const ilikeCall = calls.find((c) => c.method === "ilike");
    expect(ilikeCall?.args[1]).toBe("%50\\%\\_off\\\\deal%");
  });

  it("a book relation the caller's RLS hides (soft-deleted) degrades to an honest 'Untitled' rather than throwing", async () => {
    getUserEmbeddingsMock.mockResolvedValueOnce({ status: "no_key" });
    const { client } = makeClient({ textRows: [{ id: "c1", book_id: "b1", text: "orphaned chunk", page_start: null, page_end: null, books: null }] });
    const result = await searchLibrary(client, "u1", "orphaned");
    if (result.mode !== "text") throw new Error("expected text mode");
    expect(result.hits[0]!.bookTitle).toBe("Untitled");
  });

  it("unavailable -- a real attempt failed, surfaced honestly, never silently swapped for a text result", async () => {
    getUserEmbeddingsMock.mockResolvedValueOnce({ status: "unavailable", message: "OpenAI rejected that key." });
    const { client, calls } = makeClient({});
    const result = await searchLibrary(client, "u1", "habits");
    expect(result).toEqual({ mode: "unavailable", message: "OpenAI rejected that key." });
    expect(calls.length).toBe(0); // never falls through to the text-search DB call
  });

  it("ok -- calls match_source_chunks with the query vector as a pgvector text literal and the provider's exact model tag", async () => {
    getUserEmbeddingsMock.mockResolvedValueOnce({ status: "ok", embeddings: [[0.1, 0.2, 0.3]], provider: "openai" });
    const { client, calls } = makeClient({
      rpcRows: [{ id: "c1", book_id: "b1", book_title: "Atomic Habits", text: "a claim about habits", page_start: 12, page_end: 13, similarity: 0.87 }],
    });
    const result = await searchLibrary(client, "u1", "habits");
    expect(result).toEqual({
      mode: "semantic",
      hits: [{ chunkId: "c1", bookId: "b1", bookTitle: "Atomic Habits", excerpt: "a claim about habits", pageStart: 12, pageEnd: 13, similarity: 0.87 }],
      unindexedHits: [],
    });
    const rpcCall = calls.find((c) => c.method === "rpc:match_source_chunks");
    expect(rpcCall?.args[0]).toEqual({ p_query_embedding: "[0.1,0.2,0.3]", p_embedding_model: "openai:text-embedding-3-small", p_match_count: 8 });
  });

  it("ok with google provider tags the query with google's own model name, not openai's", async () => {
    getUserEmbeddingsMock.mockResolvedValueOnce({ status: "ok", embeddings: [[0.4]], provider: "google" });
    const { client, calls } = makeClient({ rpcRows: [] });
    await searchLibrary(client, "u1", "habits");
    const rpcCall = calls.find((c) => c.method === "rpc:match_source_chunks");
    expect((rpcCall?.args[0] as { p_embedding_model: string }).p_embedding_model).toBe("google:gemini-embedding-001");
  });

  it("a long chunk is truncated to a bounded excerpt with an ellipsis, not returned whole", async () => {
    getUserEmbeddingsMock.mockResolvedValueOnce({ status: "ok", embeddings: [[0.1]], provider: "openai" });
    const longText = "x".repeat(500);
    const { client } = makeClient({
      rpcRows: [{ id: "c1", book_id: "b1", book_title: "T", text: longText, page_start: null, page_end: null, similarity: 0.5 }],
    });
    const result = await searchLibrary(client, "u1", "habits");
    if (result.mode !== "semantic") throw new Error("expected semantic mode");
    expect(result.hits[0]!.excerpt.length).toBeLessThan(500);
    expect(result.hits[0]!.excerpt.endsWith("…")).toBe(true);
  });

  it("a DB error from the RPC throws rather than silently returning zero results", async () => {
    getUserEmbeddingsMock.mockResolvedValueOnce({ status: "ok", embeddings: [[0.1]], provider: "openai" });
    const { client } = makeClient({ rpcError: { message: "function match_source_chunks does not exist" } });
    await expect(searchLibrary(client, "u1", "habits")).rejects.toBeTruthy();
  });

  it("a very long query is cut to 500 characters before it is embedded, which bounds what one search can cost", async () => {
    getUserEmbeddingsMock.mockResolvedValueOnce({ status: "unavailable", message: "x" });
    const { client } = makeClient({});
    await searchLibrary(client, "u1", `  ${"a".repeat(5000)}  `);
    const sent = (getUserEmbeddingsMock.mock.calls.at(-1)![2] as string[])[0]!;
    expect(sent).toHaveLength(500);
  });

  it("a spend limit reached on the embedding call is shown as unavailable and never reaches the database", async () => {
    getUserEmbeddingsMock.mockResolvedValueOnce({ status: "unavailable", message: "You've reached your AI budget for 2026-12." });
    const { client, calls } = makeClient({});
    const result = await searchLibrary(client, "u1", "habits");
    expect(result).toEqual({ mode: "unavailable", message: "You've reached your AI budget for 2026-12." });
    expect(calls).toHaveLength(0);
  });

  describe("P7: books with no index are still found, by plain text", () => {
    it("with a key, a second lookup finds plain matches only among chunks this model cannot see (no vector, or another model's), scoped and without hidden books", async () => {
      getUserEmbeddingsMock.mockResolvedValueOnce({ status: "ok", embeddings: [[0.1]], provider: "openai" });
      const { client, calls } = makeClient({
        rpcRows: [],
        textRows: [{ id: "c7", book_id: "b7", text: "a passage about habits", page_start: 4, page_end: 4, books: { title: "Never Indexed" } }],
      });
      const result = await searchLibrary(client, "u1", "habits");
      if (result.mode !== "semantic") throw new Error("expected semantic mode");
      expect(result.unindexedHits).toEqual([{ chunkId: "c7", bookId: "b7", bookTitle: "Never Indexed", excerpt: "a passage about habits", pageStart: 4, pageEnd: 4, similarity: null }]);
      expect(calls.some((c) => c.method === "eq" && c.args[0] === "user_id" && c.args[1] === "u1")).toBe(true);
      expect(calls.some((c) => c.method === "is" && c.args[0] === "books.deleted_at" && c.args[1] === null)).toBe(true);
      expect(calls.some((c) => c.method === "ilike" && c.args[0] === "text" && c.args[1] === "%habits%")).toBe(true);
      const orCall = calls.find((c) => c.method === "or")!;
      expect(orCall.args[0]).toBe('embedding.is.null,embedding_model.is.null,embedding_model.neq."openai:text-embedding-3-small"');
    });

    it("the plain lookup uses the tag of the provider in use (google's, not openai's)", async () => {
      getUserEmbeddingsMock.mockResolvedValueOnce({ status: "ok", embeddings: [[0.1]], provider: "google" });
      const { client, calls } = makeClient({ rpcRows: [] });
      await searchLibrary(client, "u1", "habits");
      expect(String(calls.find((c) => c.method === "or")!.args[0])).toContain('"google:gemini-embedding-001"');
    });

    it("the person's words are escaped in that lookup too (a % is a % and the quote in a model tag cannot be reached by the query)", async () => {
      getUserEmbeddingsMock.mockResolvedValueOnce({ status: "ok", embeddings: [[0.1]], provider: "openai" });
      const { client, calls } = makeClient({ rpcRows: [] });
      await searchLibrary(client, "u1", '50%_off",embedding.is.null');
      expect(calls.find((c) => c.method === "ilike")!.args[1]).toBe('%50\\%\\_off",embedding.is.null%');
      expect(String(calls.find((c) => c.method === "or")!.args[0])).not.toContain("50");
    });

    it("a failed plain lookup never hides the ranked results (they come back, with none of the extra)", async () => {
      getUserEmbeddingsMock.mockResolvedValueOnce({ status: "ok", embeddings: [[0.1]], provider: "openai" });
      const { client } = makeClient({
        rpcRows: [{ id: "c1", book_id: "b1", book_title: "T", text: "x", page_start: null, page_end: null, similarity: 0.5 }],
        textError: { message: "boom" },
      });
      const result = await searchLibrary(client, "u1", "habits");
      if (result.mode !== "semantic") throw new Error("expected semantic mode");
      expect(result.hits).toHaveLength(1);
      expect(result.unindexedHits).toEqual([]);
    });

    it("without a key the whole search is plain text already: no 'not indexed' filter and no second list", async () => {
      getUserEmbeddingsMock.mockResolvedValueOnce({ status: "no_key" });
      const { client, calls } = makeClient({ textRows: [] });
      const result = await searchLibrary(client, "u1", "habits");
      expect(result.mode).toBe("text");
      expect(calls.some((c) => c.method === "or")).toBe(false);
    });

    it("the lookup is bounded (8 rows) and never writes anything: it only selects", async () => {
      getUserEmbeddingsMock.mockResolvedValueOnce({ status: "ok", embeddings: [[0.1]], provider: "openai" });
      const { client, calls } = makeClient({ rpcRows: [] });
      await searchLibrary(client, "u1", "habits");
      expect(calls.find((c) => c.method === "limit")!.args[0]).toBe(8);
      expect(calls.filter((c) => /insert|update|upsert|delete/.test(c.method))).toHaveLength(0);
    });
  });
});
