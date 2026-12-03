import { describe, expect, it, vi, beforeEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const requireUserMock = vi.fn(async () => ({ supabase: {} as unknown as SupabaseClient, userId: "user-1" }));
vi.mock("@/lib/supabase/auth", () => ({
  requireUser: () => requireUserMock(),
}));

const searchLibraryMock = vi.fn();
vi.mock("@/lib/self-mastery/semantic-search", () => ({
  searchLibrary: (...args: unknown[]) => searchLibraryMock(...args),
}));

const { searchMyLibrary } = await import("../search-actions");

beforeEach(() => {
  requireUserMock.mockClear();
  searchLibraryMock.mockReset();
});

describe("searchMyLibrary", () => {
  it("resolves the caller via requireUser and passes their id + the raw query through to searchLibrary", async () => {
    searchLibraryMock.mockResolvedValue({ mode: "text", hits: [] });
    await searchMyLibrary("habit formation");
    expect(searchLibraryMock).toHaveBeenCalledWith(expect.anything(), "user-1", "habit formation");
  });

  it("returns whatever searchLibrary returns, unmodified", async () => {
    const result = { mode: "semantic" as const, hits: [{ chunkId: "c1", bookId: "b1", bookTitle: "T", excerpt: "e", pageStart: null, pageEnd: null, similarity: 0.9 }], unindexedHits: [] };
    searchLibraryMock.mockResolvedValue(result);
    expect(await searchMyLibrary("habits")).toEqual(result);
  });

  it("a search text that is not text is an empty search, and a very long one is cut to 500 characters", async () => {
    searchLibraryMock.mockResolvedValue({ mode: "text", hits: [] });
    for (const bad of [42, { a: 1 }, null, undefined, ["habits"]]) {
      await searchMyLibrary(bad as never);
      expect(searchLibraryMock).toHaveBeenLastCalledWith(expect.anything(), "user-1", "");
    }
    await searchMyLibrary("q".repeat(50_000));
    expect(searchLibraryMock).toHaveBeenLastCalledWith(expect.anything(), "user-1", "q".repeat(500));
  });

  it("a signed-out caller is refused before any search runs", async () => {
    requireUserMock.mockRejectedValueOnce(new Error("not signed in"));
    await expect(searchMyLibrary("habits")).rejects.toThrow("not signed in");
    expect(searchLibraryMock).not.toHaveBeenCalled();
  });

  it("a database failure becomes a plain 'unavailable' message, not a crash or a raw error", async () => {
    searchLibraryMock.mockRejectedValue(new Error('relation "source_chunks" exploded'));
    const r = await searchMyLibrary("habits");
    expect(r).toEqual({ mode: "unavailable", message: expect.stringMatching(/isn't working right now/i) });
    expect(JSON.stringify(r)).not.toMatch(/source_chunks/);
  });
});
