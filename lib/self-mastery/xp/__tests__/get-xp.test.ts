import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: vi.fn(), getProfile: vi.fn() }));
import { loadXpRows, PAGE } from "../get-xp";

type Call = [string, ...unknown[]];
function fake(tables: Record<string, unknown[]>, fail?: string) {
  const calls: Record<string, Call[]> = {};
  const client = {
    from(table: string) {
      const log: Call[] = (calls[table] ??= []);
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "gte", "order"]) q[m] = (...a: unknown[]) => (log.push([m, ...a]), q);
      q.range = async (from: number, to: number) => (table === fail ? { data: null, error: new Error("no") } : { data: (tables[table] ?? []).slice(from, to + 1), error: null });
      return q;
    },
  };
  return { client: client as never, calls };
}

describe("loadXpRows", () => {
  it("reads only the person's own rows, only Good and Easy, remembered, adopted and passed", async () => {
    const { client, calls } = fake({
      reviews: [{ card_id: "c1", book_id: "b1", reviewed_at: "t1" }],
      book_recalls: [{ id: "r1", book_id: "b2", made_at: "t2" }],
      book_recall_ideas: [{ recall_id: "r1", lesson_id: "l1" }, { recall_id: "gone", lesson_id: "l2" }],
      lesson_promotions: [{ id: "p1", lesson_id: "l3", lessons: { book_id: "b3" } }],
      lesson_verdicts: [{ promotion_id: "p1", verdict_at: "t3" }, { promotion_id: "gone", verdict_at: "t3" }],
      book_tests: [{ book_id: "b1", finished_at: "t4" }, { book_id: "b2", finished_at: null }],
    });
    expect(await loadXpRows(client, "me")).toEqual({
      recalls: [{ cardId: "c1", bookId: "b1", at: "t1" }],
      remembered: [{ lessonId: "l1", bookId: "b2", at: "t2" }],
      applied: [{ lessonId: "l3", bookId: "b3", at: "t3" }],
      passed: [{ bookId: "b1", at: "t4" }],
    });
    for (const t of ["reviews", "book_recalls", "book_recall_ideas", "lesson_promotions", "lesson_verdicts", "book_tests"]) expect(calls[t]).toContainEqual(["eq", "user_id", "me"]);
    expect(calls.reviews).toContainEqual(["gte", "rating", 3]);
    expect(calls.book_recall_ideas).toContainEqual(["eq", "mark", "remembered"]);
    expect(calls.lesson_verdicts).toContainEqual(["eq", "verdict", "adopted"]);
    expect(calls.book_tests).toContainEqual(["eq", "passed", true]);
  });

  it("reads past one page", async () => {
    const { client } = fake({ reviews: Array.from({ length: PAGE + 5 }, (_, i) => ({ card_id: `c${i}`, reviewed_at: "t" })) });
    expect((await loadXpRows(client, "me")).recalls).toHaveLength(PAGE + 5);
  });

  it.each(["reviews", "book_recalls", "book_recall_ideas", "lesson_promotions", "lesson_verdicts", "book_tests"])("a failed read of %s throws", async (t) => {
    await expect(loadXpRows(fake({}, t).client, "me")).rejects.toThrow("no");
  });
});
