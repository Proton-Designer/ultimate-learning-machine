import { describe, expect, it } from "vitest";
import { countMarks, MAX_WRITTEN_CHARS } from "../rules";
import { asWritten, loadRecall, loadRecallBook, PAST_SHOWN, saveRecall, setMark } from "../store";

type Row = Record<string, unknown>;
interface Request {
  table: string;
  columns: string;
  filters: string[];
}
type Fail = (r: Request) => { code?: string; message: string } | undefined;

/** A small fake: every filter is applied, rows are paged and limited as asked, and each request is written down. */
function fake(tables: Record<string, Row[]>, fail?: Fail) {
  const requests: Request[] = [];
  const client = {
    from(table: string) {
      const tests: ((r: Row) => boolean)[] = [];
      const orders: [string, boolean][] = [];
      const request: Request = { table, columns: "", filters: [] };
      let head = false;
      let cap = Infinity;
      let from = 0;
      let patch: Row | null = null;
      const run = () => {
        requests.push(request);
        const error = fail?.(request);
        if (error) return { data: null, count: null, error };
        const found = (tables[table] ?? []).filter((r) => tests.every((t) => t(r)));
        if (patch) found.forEach((r) => Object.assign(r, patch));
        found.sort((a, b) => {
          for (const [c, up] of orders) if (a[c] !== b[c]) return (a[c]! < b[c]! ? -1 : 1) * (up ? 1 : -1);
          return 0;
        });
        // as the real API: never more than 1000 rows in one answer
        const page = found.slice(from, from + Math.min(cap, 1000));
        return { data: head ? null : page.map((r) => ({ ...r })), count: found.length, error: null };
      };
      const chain = {
        select: (columns: string, o?: { head?: boolean }) => ((request.columns = columns), (head = Boolean(o?.head)), chain),
        update: (p: Row) => ((patch = p), chain),
        eq: (c: string, v: unknown) => (request.filters.push(`eq ${c}`), tests.push((r) => r[c] === v), chain),
        is: (c: string, v: unknown) => (request.filters.push(`is ${c}`), tests.push((r) => r[c] === v), chain),
        in: (c: string, v: unknown[]) => (request.filters.push(`in ${c} ${v.length}`), tests.push((r) => v.includes(r[c])), chain),
        order: (c: string, o?: { ascending?: boolean }) => (orders.push([c, o?.ascending !== false]), chain),
        limit: (n: number) => ((cap = n), chain),
        range: (a: number, b: number) => ((from = a), (cap = b - a + 1), chain),
        maybeSingle: async () => {
          const r = run();
          return { data: r.data?.[0] ?? null, error: r.error };
        },
        then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, no),
      };
      return chain;
    },
  };
  return { client: client as unknown as Parameters<typeof loadRecall>[0], requests, tables };
}

const book = (id: string, more: Row = {}) => ({ id, user_id: "u", title: `Book ${id}`, status: "ready", deleted_at: null, ...more });
const lesson = (id: string, more: Row = {}) => ({ id, user_id: "u", book_id: "b", title: `Idea ${id}`, core_claim: `Claim ${id}`, rank: null, status: "active", hidden_at: null, ...more });
const recall = (id: string, day: number, more: Row = {}) => ({ id, user_id: "u", book_id: "b", written: `text ${id}`, made_at: `2026-11-${String(day).padStart(2, "0")}T10:00:00Z`, ...more });
const idea = (recallId: string, lessonId: string, mark: string | null = null) => ({ user_id: "u", recall_id: recallId, lesson_id: lessonId, mark });

const world = () => ({
  books: [book("b"), book("other"), book("binned", { deleted_at: "2026-11-01T00:00:00Z" }), book("busy", { status: "processing" }), book("theirs", { user_id: "v" })],
  lessons: [lesson("l2", { rank: 2 }), lesson("l1", { rank: 1 }), lesson("l9"), lesson("l8"), lesson("gone", { status: "archived" }), lesson("elsewhere", { book_id: "other" })],
  book_recalls: [recall("old", 1), recall("new", 2), recall("ofOther", 3, { book_id: "other" }), recall("theirs", 4, { user_id: "v" })],
  book_recall_ideas: [idea("old", "l1", "remembered"), idea("old", "l2", "missed"), idea("old", "l8", "partly"), idea("old", "l9"), idea("new", "l1")],
});

describe("a book's free recall page", () => {
  it("counts the active ideas and lists this book's own recalls, newest first, with their marks", async () => {
    const found = await loadRecallBook(fake(world()).client, "u", "b");
    expect(found).toMatchObject({ bookTitle: "Book b", available: true, ideas: 4 });
    expect(found!.past.map((p) => p.id)).toEqual(["new", "old"]);
    expect(found!.past[1]!.counts).toEqual({ total: 4, remembered: 1, partly: 1, missed: 1, unmarked: 1 });
    expect(found!.past[0]!.counts).toEqual({ total: 1, remembered: 0, partly: 0, missed: 0, unmarked: 1 });
  });

  it("a lesson the person hid (Not useful) is not counted among the book's ideas", async () => {
    const w = world();
    w.lessons.push(lesson("hid", { hidden_at: "2026-12-14T10:00:00Z" }));
    expect(await loadRecallBook(fake(w).client, "u", "b")).toMatchObject({ ideas: 4 });
  });

  it("reads no title or text of an idea: nothing of the book can show before Done", async () => {
    const { client, requests } = fake(world());
    const found = await loadRecallBook(client, "u", "b");
    expect(requests.filter((r) => r.table === "lessons").map((r) => r.columns)).toEqual(["id"]);
    expect(JSON.stringify(found)).not.toMatch(/Idea |Claim /);
  });

  it.each(["binned", "busy", "theirs", "nothing"])("no page for a book that is %s", async (id) => {
    expect(await loadRecallBook(fake(world()).client, "u", id)).toBeNull();
    expect(await loadRecall(fake(world()).client, "u", id, "old")).toBeNull();
  });

  it("says 'not set up' while the tables are missing", async () => {
    const { client } = fake(world(), (r) => (r.table === "book_recalls" ? { code: "PGRST205", message: "Could not find the table" } : undefined));
    expect(await loadRecallBook(client, "u", "b")).toMatchObject({ available: false, past: [] });
  });

  it.each(["books", "book_recalls", "lessons", "book_recall_ideas"])("a failed read of %s is a failure, never 'none'", async (table) => {
    const fail: Fail = (r) => (r.table === table ? { code: "XX000", message: `no ${table}` } : undefined);
    await expect(loadRecallBook(fake(world(), fail).client, "u", "b")).rejects.toMatchObject({ message: `no ${table}` });
    await expect(loadRecall(fake(world(), fail).client, "u", "b", "old")).rejects.toMatchObject({ message: `no ${table}` });
  });

  it("every read is narrowed to the person's own rows", async () => {
    const { client, requests } = fake(world());
    await loadRecallBook(client, "u", "b");
    await loadRecall(client, "u", "b", "old");
    expect(requests.length).toBeGreaterThan(6);
    expect(requests.filter((r) => !r.filters.includes("eq user_id"))).toEqual([]);
  });

  it("more than a thousand idea rows are read in pages, and only the newest recalls are listed", async () => {
    const recalls = Array.from({ length: PAST_SHOWN + 3 }, (_, i) => recall(`r${String(i).padStart(2, "0")}`, 1, { made_at: new Date(Date.parse("2026-11-01T00:00:00Z") + i * 60_000).toISOString() }));
    const ideas = recalls.flatMap((r) => Array.from({ length: 30 }, (_, k) => idea(r.id, `x${String(k).padStart(2, "0")}`, "remembered")));
    const { client, requests } = fake({ ...world(), book_recalls: recalls, book_recall_ideas: ideas });
    const found = await loadRecallBook(client, "u", "b");
    expect(found!.past).toHaveLength(PAST_SHOWN);
    expect(found!.past.at(-1)!.id).toBe("r03");
    expect(found!.past.every((p) => p.counts.remembered === 30)).toBe(true);
    expect(requests.filter((r) => r.table === "book_recall_ideas")).toHaveLength(2);
  });
});

describe("one saved recall", () => {
  it("lists its ideas in the book's order (by rank, then id), with each mark", async () => {
    const found = await loadRecall(fake(world()).client, "u", "b", "old");
    expect(found!.written).toBe("text old");
    expect(found!.ideas.map((i) => [i.lessonId, i.mark])).toEqual([["l1", "remembered"], ["l2", "missed"], ["l8", "partly"], ["l9", null]]);
    expect(found!.ideas[0]).toMatchObject({ title: "Idea l1", claim: "Claim l1" });
  });

  it.each(["ofOther", "theirs", "none"])("not found: %s", async (id) => {
    expect(await loadRecall(fake(world()).client, "u", "b", id)).toBeNull();
  });

  it("250 ideas are read in groups of 100", async () => {
    const lessons = Array.from({ length: 250 }, (_, i) => lesson(`m${String(i).padStart(3, "0")}`, { rank: 250 - i }));
    const { client, requests } = fake({ ...world(), lessons, book_recall_ideas: lessons.map((l) => idea("old", l.id)) });
    const found = await loadRecall(client, "u", "b", "old");
    expect(found!.ideas).toHaveLength(250);
    expect(found!.ideas[0]!.lessonId).toBe("m249");
    expect(requests.filter((r) => r.table === "lessons").map((r) => r.filters.at(-1))).toEqual(["in id 100", "in id 100", "in id 50"]);
  });
});

describe("saving", () => {
  const rpc = (answer: { data?: unknown; error?: unknown }) => {
    const calls: unknown[][] = [];
    return { calls, client: { rpc: async (...a: unknown[]) => (calls.push(a), { data: null, error: null, ...answer }) } as unknown as Parameters<typeof saveRecall>[0] };
  };

  it("one call of save_recall with the device's id", async () => {
    const { client, calls } = rpc({ data: "saved" });
    expect(await saveRecall(client, "b", "r", "words")).toBe("saved");
    expect(calls).toEqual([["save_recall", { p_id: "r", p_book_id: "b", p_written: "words" }]]);
  });

  it.each([
    [{ code: "PGRST202", message: "Could not find the function" }, "not_set_up"],
    [{ code: "42883", message: "function does not exist" }, "not_set_up"],
    [{ code: "P0001", message: "save_recall: book not available" }, "no_book"],
    [{ code: "P0001", message: "save_recall: this book has no ideas" }, "no_ideas"],
  ])("%o is told as %s", async (error, outcome) => {
    expect(await saveRecall(rpc({ error }).client, "b", "r", "words")).toBe(outcome);
  });

  it("any other error is thrown", async () => {
    await expect(saveRecall(rpc({ error: { code: "XX000", message: "boom" } }).client, "b", "r", "words")).rejects.toMatchObject({ message: "boom" });
  });

  it("a mark changes that one row; no row changed, or an error, is a failure", async () => {
    const { client, tables } = fake(world());
    await setMark(client, "u", "old", "l9", "partly");
    expect(tables.book_recall_ideas.map((i) => i.mark)).toEqual(["remembered", "missed", "partly", "partly", null]);
    await setMark(client, "u", "old", "l9", null);
    expect(tables.book_recall_ideas[3]!.mark).toBeNull();
    await expect(setMark(client, "u", "old", "elsewhere", "missed")).rejects.toThrow("no such idea");
    await expect(setMark(client, "v", "old", "l9", "missed")).rejects.toThrow("no such idea");
    await expect(setMark(fake(world(), () => ({ message: "down" })).client, "u", "old", "l9", "missed")).rejects.toMatchObject({ message: "down" });
  });
});

describe("the text as it is saved", () => {
  it("no character the database refuses, one kind of line end", () => {
    expect(asWritten("a\u0000b\r\nc\rd\ud800e")).toBe("ab\nc\nd�e");
  });
  it("never cut: the end of a long text is still there", () => {
    expect(asWritten(`${"a".repeat(MAX_WRITTEN_CHARS)}😀tail`).endsWith("a😀tail")).toBe(true);
  });
  it("counts", () => {
    expect(countMarks(["missed", null, "missed", "partly", "remembered"])).toEqual({ total: 5, remembered: 1, partly: 1, missed: 2, unmarked: 1 });
  });
});
