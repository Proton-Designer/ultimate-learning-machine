import { describe, expect, it } from "vitest";

import { loadBookDetail, loadBookExtras, orderLessons, saveBookGoal, type BookDetailLesson, type BookExtras } from "../book";
import { fakeClient } from "./fake-client";

const row = { id: "b", user_id: "me", title: "T", author: null, status: "ready", stage: "done", progress_pct: 100, error_message: null, created_at: "2026-12-01T00:00:00Z", ready_at: null, ingestion_mode: "standard", reader_status: "none", reader_word_count: null, reader_source_url: "javascript:alert(1)", file_path: null, reader_source: null };
const lesson = (id: string, section: string | null) => ({ id, user_id: "me", book_id: "b", status: "active", title: id, core_claim: "c", mechanism: "m", action_template: "a", evidence_strength: null, provenance_quote: "q", page_ref: 3, source_chunk_id: null, section_id: section });

describe("the phone's book page", () => {
  it("gives the lessons with their chapter; the placeholder chapter name is not a chapter; an odd link is dropped", async () => {
    const { client } = fakeClient({ books: [row], lessons: [lesson("l1", "s1"), lesson("l2", "s2")], book_sections: [{ id: "s1", title: "Full Book" }, { id: "s2", title: "Debt" }], cards: [{ id: "k", lesson_id: "l1", book_id: "b", user_id: "me", prompt_type: "free_recall", suspended_at: null }] });
    const found = (await loadBookDetail(client, "me", "b"))!;
    expect(found.lessons.map((l) => l.sectionTitle)).toEqual([null, "Debt"]);
    expect(found.lessons[0]!.cards).toEqual([expect.objectContaining({ cardId: "k", state: "new", paused: false })]);
    expect(found.sourceUrl).toBeNull();
  });
  it("a book that isn't there is null; a failed read throws", async () => {
    expect(await loadBookDetail(fakeClient({ books: [] }).client, "me", "b")).toBeNull();
    await expect(loadBookDetail(fakeClient({ books: [row] }, { fail: ["lessons"] }).client, "me", "b")).rejects.toBeTruthy();
  });
  it("each extra fails on its own and says so", async () => {
    const extras = await loadBookExtras(fakeClient({ user_context: [], lesson_examples: [], book_goals: [], book_rankings: [], lesson_foundations: [] }, { fail: ["book_goals", "book_test_overview"] }).client, "me", "b", ["l1"]);
    expect(extras.goal).toBe("failed");
    expect(extras.finalTest).toBe("failed");
    expect(extras.own).toEqual({ hasProfile: false, examples: new Map() });
  });
});

const named = (id: string) => ({ id }) as BookDetailLesson;
const list = [named("a"), named("b"), named("c")];
const extras = (ranking: BookExtras["ranking"], foundations: BookExtras["foundations"]) => ({ ranking, foundations });
const ranked = { byLesson: new Map([["c", { tier: "core" as const, reason: "r" }]]) };

describe("the order of a book's lessons", () => {
  const ids = (r: { lessons: BookDetailLesson[] }) => r.lessons.map((l) => l.id).join("");
  it("core first when ranked, the list order when asked or when there is no ranking to read", () => {
    expect(ids(orderLessons(list, extras(ranked, { needs: null }), "usual"))).toBe("cab");
    expect(orderLessons(list, extras(ranked, { needs: null }), "usual").shown).toBe("core_first");
    expect(ids(orderLessons(list, extras(ranked, { needs: null }), "list"))).toBe("abc");
    expect(orderLessons(list, extras("failed", "failed"), "foundations")).toMatchObject({ shown: "list" });
  });
  it("foundations first when asked: an idea comes after the ones it builds on", () => {
    const result = orderLessons(list, extras({ byLesson: null }, { needs: new Map([["a", ["b"]]]) }), "foundations");
    expect(ids(result)).toBe("bac");
    expect(result.shown).toBe("foundations");
  });
});

describe("a book's goal", () => {
  it("too long is refused before anything is written; an empty text removes it", async () => {
    const { client, calls, tables } = fakeClient({ book_goals: [{ user_id: "me", book_id: "b", goal: "calm" }] });
    expect(await saveBookGoal(client, "me", "b", "x".repeat(41))).toEqual({ ok: false });
    expect(calls).toHaveLength(0);
    expect(await saveBookGoal(client, "me", "b", "  ")).toEqual({ ok: true, goal: null });
    expect(tables.book_goals).toHaveLength(0);
    expect(await saveBookGoal(client, "me", "b", "  plain   money ")).toEqual({ ok: true, goal: "plain money" });
  });
});
