import { beforeEach, describe, expect, it, vi } from "vitest";

import { readerDocPath as webDocPath } from "../../../lib/reader/server/paths";
import { loadReader, readerDocPath } from "./reader";

const BOOK = "11111111-1111-4111-8111-111111111111";
const state = { bookError: null as unknown, positionError: null as unknown };

// a tiny stand-in for the Supabase client: only the calls loadReader makes
function query(table: string) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is"]) q[m] = () => q;
  q.maybeSingle = async () => {
    if (table === "books") return state.bookError ? { data: null, error: state.bookError } : { data: { id: BOOK, title: "T", author: null, reader_status: "ready", reader_word_count: 10 }, error: null };
    if (table === "reader_positions") return state.positionError ? { data: null, error: state.positionError } : { data: { word_index: 500 }, error: null };
    return { data: null, error: null };
  };
  return q;
}
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) },
    from: (t: string) => query(t),
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://x/doc" } }) }) },
  },
}));


beforeEach(() => {
  state.bookError = null;
  state.positionError = null;
  vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ version: 1, title: "T", author: null, source: "text", sourceUrl: null, blocks: [], chapters: [], wordCount: 0 }) }));
});

describe("phone reader", () => {
  it("reads the same stored document the web writes", () => {
    expect(readerDocPath("u1", "b1")).toBe(webDocPath("u1", "b1"));
  });

  it("opens at the saved place", async () => {
    const r = await loadReader(BOOK);
    expect(r.ok && r.value.wordIndex).toBe(500);
  });

  it("never opens at the start when the saved place couldn't be read", async () => {
    state.positionError = { message: "network" };
    const r = await loadReader(BOOK);
    expect(r).toEqual({ ok: false, message: "The book couldn't be loaded. Check your connection and try again." });
  });

  it("says couldn't be loaded, not 'not found', when the book read fails", async () => {
    state.bookError = { message: "network" };
    const r = await loadReader(BOOK);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(/couldn't be loaded/);
  });
});
