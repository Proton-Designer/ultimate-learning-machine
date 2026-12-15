import { describe, expect, it } from "vitest";
import { loadWeakSpots } from "../store";

type Row = Record<string, unknown>;
/** A small fake of the reads: every filter is applied, rows are paged as asked, and each request is written down. */
function fake(tables: Record<string, Row[]>, fail?: (table: string, filters: string[]) => boolean) {
  const requests: { table: string; filters: string[] }[] = [];
  const client = {
    from(table: string) {
      const tests: ((r: Row) => boolean)[] = [];
      const filters: string[] = [];
      const chain = {
        select: () => chain,
        eq: (c: string, v: unknown) => (filters.push(`eq ${c}`), tests.push((r) => r[c] === v), chain),
        is: (c: string, v: unknown) => (filters.push(`is ${c}`), tests.push((r) => r[c] === v), chain),
        in: (c: string, v: unknown[]) => (filters.push(`in ${c} ${v.length}`), tests.push((r) => v.includes(r[c])), chain),
        order: () => chain,
        range: async (from: number, to: number) => {
          requests.push({ table, filters });
          if (fail?.(table, filters)) return { data: null, error: new Error(`no ${table}`) };
          return { data: (tables[table] ?? []).filter((r) => tests.every((t) => t(r))).slice(from, to + 1), error: null };
        },
      };
      return chain;
    },
  };
  return { client: client as unknown as Parameters<typeof loadWeakSpots>[0], requests };
}

/** `ideas` lessons of one book, each with one card missed twice. */
function missedTwice(ideas: number, extra: Row[] = []) {
  const ids = Array.from({ length: ideas }, (_, i) => i);
  const review = (i: number, k: number) => ({ user_id: "u", card_id: `c${i}`, rating: 1, confidence: null, reviewed_at: `2026-12-0${k}T10:00:00Z` });
  return {
    books: [{ id: "b", user_id: "u", title: "Book", status: "ready", deleted_at: null }],
    lessons: ids.map((i) => ({ id: `l${i}`, user_id: "u", book_id: "b", title: `Idea ${i}`, status: "active", hidden_at: null })),
    cards: ids.map((i) => ({ id: `c${i}`, user_id: "u", lesson_id: `l${i}`, suspended_at: null })),
    reviews: [...ids.flatMap((i) => [review(i, 2), review(i, 1)]), ...extra],
  };
}

describe("reading the weak spots", () => {
  it("a lesson the person hid (Not useful) is never a weak spot", async () => {
    const tables = missedTwice(2);
    Object.assign(tables.lessons[1]!, { hidden_at: "2026-12-14T10:00:00Z" });
    const { client, requests } = fake(tables);
    expect((await loadWeakSpots(client, "u", "UTC")).map((s) => s.lessonId)).toEqual(["l0"]);
    expect(requests.find((r) => r.table === "lessons")!.filters).toContain("is hidden_at");
  });
  it("never one read per card: 250 weak ideas take a handful of reads", async () => {
    const { client, requests } = fake(missedTwice(250));
    expect(await loadWeakSpots(client, "u", "UTC")).toHaveLength(250);
    // 1 of misses, 3 chunks each of cards, lessons, cards of lessons and answers, 1 of books
    expect(requests.length).toBeLessThanOrEqual(15);
  });

  it("more than a thousand answers are read in pages", async () => {
    const many = Array.from({ length: 1200 }, (_, k) => ({ user_id: "u", card_id: "c0", rating: 1, confidence: null, reviewed_at: new Date(Date.parse("2026-11-01T00:00:00Z") + k * 1000).toISOString() }));
    const { client, requests } = fake(missedTwice(2, many));
    const spots = await loadWeakSpots(client, "u", "UTC");
    expect(spots.map((s) => s.lessonId).sort()).toEqual(["l0", "l1"]);
    expect(requests.filter((r) => r.table === "reviews").length).toBeGreaterThanOrEqual(4);
  });

  it("every read is narrowed to the person's own rows", async () => {
    const { client, requests } = fake(missedTwice(3));
    await loadWeakSpots(client, "u", "UTC");
    expect(requests.every((r) => r.filters.includes("eq user_id"))).toBe(true);
  });

  it.each([
    ["the misses", (t: string, f: string[]) => t === "reviews" && f.includes("eq rating")],
    ["the missed cards", (t: string, f: string[]) => t === "cards" && f.some((x) => x.startsWith("in id"))],
    ["the lessons", (t: string) => t === "lessons"],
    ["the books", (t: string) => t === "books"],
    ["the cards of the ideas", (t: string, f: string[]) => t === "cards" && f.some((x) => x.startsWith("in lesson_id"))],
    ["the answers", (t: string, f: string[]) => t === "reviews" && f.some((x) => x.startsWith("in card_id"))],
  ])("a failed read of %s is a failure, never 'no weak spots'", async (_name, fail) => {
    await expect(loadWeakSpots(fake(missedTwice(2), fail).client, "u", "UTC")).rejects.toThrow(/^no /);
  });

  // the database hides a binned book from its owner by itself; the app asks for it too, which only a fake without that rule can show
  it("a binned book, an unfinished one, an archived idea and a paused card's answers are left out", async () => {
    const t = missedTwice(5);
    t.books.push({ id: "binned", user_id: "u", title: "Binned", status: "ready", deleted_at: "2026-12-01T00:00:00Z" } as never, { id: "busy", user_id: "u", title: "Busy", status: "processing", deleted_at: null });
    Object.assign(t.lessons[1]!, { book_id: "binned" });
    Object.assign(t.lessons[2]!, { book_id: "busy" });
    Object.assign(t.lessons[3]!, { status: "archived" });
    // idea 4: a paused card's good answer on a later day does not take it off
    t.cards.push({ id: "paused", user_id: "u", lesson_id: "l4", suspended_at: "2026-12-01T00:00:00Z" } as never);
    t.reviews.push({ user_id: "u", card_id: "paused", rating: 3, confidence: null, reviewed_at: "2026-12-05T10:00:00Z" } as never);
    expect((await loadWeakSpots(fake(t).client, "u", "UTC")).map((s) => s.lessonId)).toEqual(["l0", "l4"]);
  });

  it("nothing missed: one read, nothing listed", async () => {
    const { client, requests } = fake({ reviews: [] });
    expect(await loadWeakSpots(client, "u", "UTC")).toEqual([]);
    expect(requests).toHaveLength(1);
  });
});
