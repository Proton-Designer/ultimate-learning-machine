import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: vi.fn(), getProfile: vi.fn() }));
import { loadStreak } from "../get-streak";

function fake(tables: Record<string, unknown[]>, fail?: string) {
  const eqs: unknown[][] = [];
  const client = {
    from(table: string) {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "not", "order"]) q[m] = () => q;
      q.eq = (...a: unknown[]) => (eqs.push([table, ...a]), q);
      q.range = async (from: number, to: number) => (table === fail ? { data: null, error: new Error("no") } : { data: (tables[table] ?? []).slice(from, to + 1), error: null });
      return q;
    },
  };
  return { client: client as never, eqs };
}

describe("loadStreak", () => {
  it("cards, final-test answers and written recalls count, by the person's local day; own rows only", async () => {
    const { client, eqs } = fake({
      reviews: [{ reviewed_at: "2026-12-01T18:00:00Z" }],
      book_test_questions: [{ answered_at: "2026-12-03T05:30:00Z" }, { answered_at: null }], // Dec 2, 23:30 in Chicago
      book_recalls: [{ made_at: "2026-12-03T18:00:00Z" }],
    });
    expect(await loadStreak(client, "me", "America/Chicago", new Date("2026-12-03T20:00:00Z"))).toMatchObject({ days: 3, today: true });
    for (const t of ["reviews", "book_test_questions", "book_recalls"]) expect(eqs).toContainEqual([t, "user_id", "me"]);
  });
  it.each(["reviews", "book_test_questions", "book_recalls"])("a failed read of %s throws", async (t) => {
    await expect(loadStreak(fake({}, t).client, "me", "UTC")).rejects.toThrow("no");
  });
});
