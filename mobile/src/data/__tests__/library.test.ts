import { describe, expect, it } from "vitest";

import { loadLibrary } from "../library";
import { fakeClient } from "./fake-client";

const book = (id: string, more: Record<string, unknown> = {}) => ({
  id, user_id: "me", title: `Book ${id}`, author: null, status: "ready", stage: "done", progress_pct: 100, lesson_count: 1, cover_hue: null, created_at: "2026-12-01T00:00:00Z",
  ready_at: null, error_message: null, ingestion_mode: "standard", reader_status: "none", reader_word_count: null, reader_source: null, reader_source_url: null, file_path: null, ...more,
});

describe("the phone's library", () => {
  it("lists the person's books; a reader import still being prepared, or failed, is not a book yet", async () => {
    const { client, calls } = fakeClient({ books: [book("a"), book("b", { ingestion_mode: "reader", reader_status: "preparing" }), book("c", { ingestion_mode: "reader", reader_status: "failed" }), book("d", { ingestion_mode: "reader", reader_status: "ready" })] });
    const found = await loadLibrary(client, "me");
    expect(found.map((b) => b.id)).toEqual(["a", "d"]);
    expect(found[0]).toMatchObject({ memoryStrength: 0, canRead: true, readProgress: null });
    expect(calls.filter((c) => ["books", "cards", "reader_positions"].includes(c.table)).every((c) => c.eq.user_id === "me")).toBe(true);
  });
  it("memory strength counts a card never reviewed as zero; cards are read for many ids in groups", async () => {
    const books = Array.from({ length: 150 }, (_, i) => book(`b${i}`));
    const cards = [{ id: "k1", book_id: "b0", user_id: "me" }, { id: "k2", book_id: "b0", user_id: "me" }];
    const now = new Date("2026-12-04T12:00:00Z");
    const states = [{ card_id: "k1", user_id: "me", state: "review", stability: 10, difficulty: 5, due_at: now.toISOString(), reps: 1, lapses: 0, last_review_at: now.toISOString(), learning_steps: 0 }];
    const { client, calls } = fakeClient({ books, cards, card_states: states, reader_positions: [] });
    const found = await loadLibrary(client, "me", now);
    expect(found[0]!.memoryStrength).toBeGreaterThan(0.45);
    expect(found[0]!.memoryStrength).toBeLessThanOrEqual(0.5);
    expect(calls.filter((c) => c.table === "cards")).toHaveLength(2);
  });
  it("a failed read throws: it is never an empty library", async () => {
    await expect(loadLibrary(fakeClient({ books: [book("a")] }, { fail: ["cards"] }).client, "me")).rejects.toBeTruthy();
    await expect(loadLibrary(fakeClient({}, { fail: ["books"] }).client, "me")).rejects.toBeTruthy();
  });
});
