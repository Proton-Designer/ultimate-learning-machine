import { describe, expect, it } from "vitest";
import { loadBookIdeas, loadFinishedBooks } from "../books";
import { asAsked, IDEAS_PER_BOOK, SENT_WORDS } from "../rules";

type Row = Record<string, unknown>;
interface Request {
  table: string;
  filters: string[];
}
/** A small fake of the reads: filters, ordering, paging (never more than 1000 rows at once) and exact counts; each request is written down. */
function fake(tables: Record<string, Row[]>, fail?: (r: Request) => boolean) {
  const requests: Request[] = [];
  const client = {
    from(table: string) {
      const tests: ((r: Row) => boolean)[] = [];
      const orders: [string, boolean, boolean][] = [];
      const request: Request = { table, filters: [] };
      let from = 0;
      let size = 1000;
      const run = () => {
        requests.push(request);
        if (fail?.(request)) return { data: null, count: null, error: new Error(`no ${table}`) };
        const found = (tables[table] ?? []).filter((r) => tests.every((t) => t(r)));
        found.sort((a, b) => {
          for (const [c, up, nullsFirst] of orders) {
            const [x, y] = [a[c], b[c]];
            if (x === y) continue;
            if (x === null || y === null) return (x === null) === nullsFirst ? -1 : 1;
            return (x! < y! ? -1 : 1) * (up ? 1 : -1);
          }
          return 0;
        });
        return { data: found.slice(from, from + Math.min(size, 1000)), count: found.length, error: null };
      };
      const chain = {
        select: () => chain,
        eq: (c: string, v: unknown) => (request.filters.push(`eq ${c}`), tests.push((r) => r[c] === v), chain),
        is: (c: string, v: unknown) => (request.filters.push(`is ${c}`), tests.push((r) => r[c] === v), chain),
        in: (c: string, v: unknown[]) => (request.filters.push(`in ${c} ${v.length}`), tests.push((r) => v.includes(r[c])), chain),
        order: (c: string, o?: { ascending?: boolean; nullsFirst?: boolean }) => (orders.push([c, o?.ascending !== false, o?.nullsFirst === true]), chain),
        range: (a: number, b: number) => ((from = a), (size = b - a + 1), chain),
        limit: (n: number) => ((size = n), chain),
        maybeSingle: async () => {
          const r = run();
          return { data: r.data?.[0] ?? null, error: r.error };
        },
        then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, no),
      };
      return chain;
    },
  };
  return { client: client as unknown as Parameters<typeof loadFinishedBooks>[0], requests };
}

const book = (id: string, more: Row = {}) => ({ id, user_id: "u", title: `Book ${id}`, author: null, status: "ready", deleted_at: null, ...more });
const lesson = (id: string, bookId: string, more: Row = {}) => ({ id, user_id: "u", book_id: bookId, title: `Idea ${id}`, core_claim: `Claim ${id}`, action_template: `Do ${id}`, rank: null, status: "active", ...more });
const world = () => ({
  books: [book("b", { author: "Ada" }), book("a"), book("empty"), book("old"), book("binned", { deleted_at: "2026-12-01" }), book("busy", { status: "processing" }), book("theirs", { user_id: "v" })],
  lessons: [lesson("l2", "b", { rank: 2 }), lesson("l1", "b", { rank: 1 }), lesson("l0", "b"), lesson("a1", "a"), lesson("o1", "old", { status: "archived" }), lesson("x1", "binned"), lesson("y1", "busy"), lesson("z1", "theirs", { user_id: "v" })],
});

describe("the finished books to pick from", () => {
  it("the person's own ready books out of the bin that have an idea, by title", async () => {
    expect(await loadFinishedBooks(fake(world()).client, "u")).toEqual([
      { bookId: "a", title: "Book a", author: null },
      { bookId: "b", title: "Book b", author: "Ada" },
    ]);
  });
  it("every read is narrowed to the person's own rows", async () => {
    const f = fake(world());
    await loadFinishedBooks(f.client, "u");
    await loadBookIdeas(f.client, "u", "b");
    expect(f.requests.length).toBeGreaterThanOrEqual(4);
    expect(f.requests.filter((r) => !r.filters.includes("eq user_id"))).toEqual([]);
  });
  it("many books and more than a thousand ideas are all read", async () => {
    const books = Array.from({ length: 1100 }, (_, i) => book(`k${String(i).padStart(4, "0")}`));
    const lessons = books.flatMap((b, i) => (i === 1099 ? [lesson("last", b.id)] : [lesson(`${b.id}-1`, b.id), lesson(`${b.id}-2`, b.id)]));
    expect(await loadFinishedBooks(fake({ books, lessons }).client, "u")).toHaveLength(1100);
    const one = Array.from({ length: 1500 }, (_, i) => lesson(`m${String(i).padStart(4, "0")}`, "a"));
    expect((await loadFinishedBooks(fake({ books: [book("a"), book("b")], lessons: [...one, lesson("z", "b")] }).client, "u")).map((b) => b.bookId)).toEqual(["a", "b"]);
  });
  it.each(["books", "lessons"])("a failed read of %s is a failure, never 'no books'", async (table) => {
    await expect(loadFinishedBooks(fake(world(), (r) => r.table === table).client, "u")).rejects.toThrow(`no ${table}`);
    await expect(loadBookIdeas(fake(world(), (r) => r.table === table).client, "u", "b")).rejects.toThrow(`no ${table}`);
  });
});

describe("one book's ideas to send", () => {
  it("the active ones by rank, unranked last, as the book's page lists them, with how many the book has", async () => {
    expect(await loadBookIdeas(fake(world()).client, "u", "b")).toEqual({
      bookId: "b",
      title: "Book b",
      author: "Ada",
      total: 3,
      ideas: [
        { lessonId: "l1", title: "Idea l1", claim: "Claim l1", action: "Do l1" },
        { lessonId: "l2", title: "Idea l2", claim: "Claim l2", action: "Do l2" },
        { lessonId: "l0", title: "Idea l0", claim: "Claim l0", action: "Do l0" },
      ],
    });
  });
  it(`never more than ${IDEAS_PER_BOOK}`, async () => {
    const lessons = Array.from({ length: IDEAS_PER_BOOK + 7 }, (_, i) => lesson(`n${i}`, "a", { rank: i + 1 }));
    const found = (await loadBookIdeas(fake({ books: [book("a")], lessons }).client, "u", "a"))!;
    expect(found.ideas).toHaveLength(IDEAS_PER_BOOK);
    expect(found.total).toBe(IDEAS_PER_BOOK + 7);
    expect(found.ideas.at(-1)!.lessonId).toBe(`n${IDEAS_PER_BOOK - 1}`);
  });
  it.each(["theirs", "binned", "busy", "old", "empty", "nothing"])("nothing for a book that is %s", async (id) => {
    expect(await loadBookIdeas(fake(world()).client, "u", id)).toBeNull();
  });
});

describe("what is said about which ideas go", () => {
  // lessons.rank is the order ULM put the lessons in, not their place in the book
  it("names the order of the book's page here, and claims no place in the book", () => {
    expect(SENT_WORDS).toContain(`up to ${IDEAS_PER_BOOK} of its ideas (if it has more, the first ${IDEAS_PER_BOOK} as that book's page here lists them, which need not be the book's own order)`);
    expect(SENT_WORDS).not.toContain("in the book's order");
  });
});

describe("the problem as it is sent", () => {
  it("no character that can't be kept, one line end, no blank ends, never cut", () => {
    expect(asAsked("  a\u0000b\r\nc\ud800 \n")).toBe("ab\nc�");
    expect(asAsked("x".repeat(5000))).toHaveLength(5000);
  });
});
