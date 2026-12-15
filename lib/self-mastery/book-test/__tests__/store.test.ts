// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatDay, formatWhen } from "../dates";
import { eightInTen, questionsFor } from "../rules";
import { loadBookTestState, loadMasteredBooks, loadMissed, loadTestPage } from "../store";

const requireUser = vi.fn();
const getProfile = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser(), getProfile: () => getProfile() }));
const { loadBookTest, loadMasteredMarks } = await import("../for-book");

type Reply = { data?: unknown; error: unknown };
/** Each table read answers from its own list of replies; every call is recorded with its table. */
function fakeClient(replies: Record<string, Reply[]>, overview?: Reply) {
  const calls: [string, string, unknown[]][] = [];
  const from = (table: string) => {
    const builder: Record<string, unknown> = {};
    const next = () => replies[table]?.shift() ?? { data: [], error: null };
    for (const name of ["select", "eq", "in", "is", "lt", "order", "limit"]) {
      builder[name] = (...args: unknown[]) => {
        calls.push([table, name, args]);
        return builder;
      };
    }
    builder.maybeSingle = async () => next();
    builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(next()).then(resolve);
    return builder;
  };
  const rpc = vi.fn(async () => overview ?? { data: null, error: null });
  return { client: { from, rpc } as never, calls, rpc };
}
const filters = (calls: [string, string, unknown[]][], table: string) => calls.filter(([t, n]) => t === table && (n === "eq" || n === "is" || n === "lt")).map(([, , a]) => a);
const overview = (over: Record<string, unknown> = {}): Reply => ({ data: { ideas: 10, learned: 8, needed: 8, open_test: null, mastered_at: null, failed_test: null, retry_at: null, ...over }, error: null });
const missedReads = (): Record<string, Reply[]> => ({
  book_test_questions: [{ data: [{ lesson_id: "l2", rating: 1, position: 1 }, { lesson_id: "gone", rating: 2, position: 2 }, { lesson_id: "l1", rating: 2, position: 3 }], error: null }],
  lessons: [{ data: [{ id: "l1", title: "One" }, { id: "l2", title: "Two" }], error: null }],
});

describe("the rules the screen says", () => {
  it("8 in 10 rounded up, at most 12 questions", () => {
    expect([1, 3, 5, 10, 11, 12].map(eightInTen)).toEqual([1, 3, 4, 8, 9, 10]);
    expect([3, 12, 40].map(questionsFor)).toEqual([3, 12, 12]);
  });
  it("dates are said in the person's timezone", () => {
    expect(formatDay("2026-12-03T23:30:00Z", "Asia/Dubai")).toBe("4 Dec 2026");
    expect(formatWhen("2026-12-03T20:05:00Z", "UTC")).toBe("3 Dec 2026, 20:05");
  });
});

describe("what a book's test is", () => {
  it("asks the database about this book", async () => {
    const f = fakeClient({}, overview());
    await loadBookTestState(f.client, "u", "b1");
    expect(f.rpc).toHaveBeenCalledWith("book_test_overview", { p_book_id: "b1" });
  });
  it.each([
    ["ready", overview(), { kind: "ready", questions: 8, missed: [] }],
    ["more learned than one test asks", overview({ ideas: 30, learned: 28, needed: 24 }), { kind: "ready", questions: 12, missed: [] }],
    ["locked", overview({ learned: 5 }), { kind: "locked", ideas: 10, learned: 5, needed: 8, missed: [] }],
    ["too few", overview({ ideas: 2, learned: 2, needed: 3 }), { kind: "too_few", ideas: 2 }],
    ["open wins over locked", overview({ learned: 0, open_test: "t" }), { kind: "open", testId: "t" }],
    ["mastered wins over all", overview({ open_test: "t", mastered_at: "2026-12-01T00:00:00Z", retry_at: "x" }), { kind: "mastered", at: "2026-12-01T00:00:00Z" }],
    ["not the person's ready book", { data: null, error: null }, { kind: "none" }],
    ["file not applied (function)", { data: null, error: { code: "PGRST202" } }, { kind: "not_set_up" }],
  ] as const)("%s", async (_name, reply, expected) => {
    expect(await loadBookTestState(fakeClient({}, reply).client, "u", "b")).toEqual(expected);
  });
  it("after a fail: the wait with the missed ideas in the order asked, only ideas the book still shows", async () => {
    const f = fakeClient(missedReads(), overview({ failed_test: "t", retry_at: "2026-12-04T10:00:00Z" }));
    expect(await loadBookTestState(f.client, "user-1", "b")).toEqual({ kind: "waiting", retryAt: "2026-12-04T10:00:00Z", missed: [{ lessonId: "l2", title: "Two" }, { lessonId: "l1", title: "One" }] });
    expect(filters(f.calls, "book_test_questions")).toEqual([["test_id", "t"], ["user_id", "user-1"], ["rating", 3]]);
    // a hidden lesson ("Not useful") is not listed as missed either
    expect(filters(f.calls, "lessons")).toEqual([["user_id", "user-1"], ["status", "active"], ["hidden_at", null]]);
  });
  it("waiting with too few ideas learned: how many are still missing", async () => {
    expect(await loadBookTestState(fakeClient({}, overview({ learned: 6, retry_at: "2026-12-04T10:00:00Z" })).client, "u", "b")).toMatchObject({ kind: "waiting", toGo: 2 });
    expect(await loadBookTestState(fakeClient({}, overview({ retry_at: "2026-12-04T10:00:00Z" })).client, "u", "b")).not.toHaveProperty("toGo");
  });
  it("a failed read of the missed ideas' names is thrown, never an empty list", async () => {
    const f = fakeClient({ book_test_questions: [{ data: [{ lesson_id: "l1", rating: 1, position: 1 }], error: null }], lessons: [{ error: new Error("lessons broke") }] });
    await expect(loadMissed(f.client, "u", "t")).rejects.toThrow("lessons broke");
  });
  it("a failed read is thrown, never read as 'nothing'", async () => {
    await expect(loadBookTestState(fakeClient({}, { error: Object.assign(new Error("boom"), { code: "XX000" }) }).client, "u", "b")).rejects.toThrow("boom");
    await expect(loadMissed(fakeClient({ book_test_questions: [{ error: new Error("boom") }] }).client, "u", "t")).rejects.toThrow("boom");
    await expect(loadMasteredBooks(fakeClient({ book_tests: [{ error: new Error("boom") }] }).client, "u", ["b"])).rejects.toThrow("boom");
    await expect(loadTestPage(fakeClient({ books: [{ error: new Error("boom") }] }).client, "u", "b")).rejects.toThrow("boom");
  });
});

describe("the test screen's reading", () => {
  const ownBook: Reply = { data: { id: "b" }, error: null };
  it("only the person's own ready book out of the bin", async () => {
    const f = fakeClient({ books: [{ data: null, error: null }] });
    expect(await loadTestPage(f.client, "user-1", "b1")).toBeNull();
    expect(filters(f.calls, "books")).toEqual([["id", "b1"], ["user_id", "user-1"], ["status", "ready"], ["deleted_at", null]]);
    expect(f.calls.some(([t]) => t === "book_tests")).toBe(false);
  });
  it("a running test: the questions still open, without their answers", async () => {
    const f = fakeClient({
      books: [ownBook],
      book_tests: [{ data: [{ id: "t", finished_at: null, passed: null }], error: null }],
      book_test_questions: [{ data: [{ card_id: "c1", position: 1, rating: 3 }, { card_id: "c2", position: 2, rating: null }, { card_id: "c3", position: 3, rating: null }], error: null }],
      cards: [{ data: [{ id: "c3", prompt: "Three?", prompt_type: "why" }, { id: "c2", prompt: "Two?", prompt_type: "cloze" }], error: null }],
    });
    expect(await loadTestPage(f.client, "u", "b")).toEqual({ kind: "running", testId: "t", total: 3, answered: 1, questions: [{ cardId: "c2", prompt: "Two?", type: "cloze" }, { cardId: "c3", prompt: "Three?", type: "why" }] });
    expect(f.calls.find(([t, n]) => t === "cards" && n === "select")![2]).toEqual(["id, prompt, prompt_type"]);
  });
  it("a finished one: the server's verdict, the count and the missed ideas", async () => {
    const reads = missedReads();
    reads.book_test_questions!.unshift({ data: [{ card_id: "c1", position: 1, rating: 3 }, { card_id: "c2", position: 2, rating: 4 }, { card_id: "c3", position: 3, rating: 2 }], error: null });
    const f = fakeClient({ ...reads, books: [ownBook], book_tests: [{ data: [{ id: "t", finished_at: "2026-12-03T10:00:00Z", passed: false }], error: null }] });
    expect(await loadTestPage(f.client, "u", "b")).toMatchObject({ kind: "result", passed: false, total: 3, right: 2, finishedAt: "2026-12-03T10:00:00Z" });
    expect(f.calls.find(([t, n]) => t === "book_tests" && n === "order")![2]).toEqual(["started_at", { ascending: false }]);
  });
  it("a failed read of an open test's questions or cards is thrown, never 'No test is running'", async () => {
    const open: Reply = { data: [{ id: "t", finished_at: null, passed: null }], error: null };
    const asked: Reply = { data: [{ card_id: "c1", position: 1, rating: null }], error: null };
    await expect(loadTestPage(fakeClient({ books: [ownBook], book_tests: [{ ...open }], book_test_questions: [{ error: new Error("questions broke") }] }).client, "u", "b")).rejects.toThrow("questions broke");
    await expect(loadTestPage(fakeClient({ books: [ownBook], book_tests: [{ ...open }], book_test_questions: [asked], cards: [{ error: new Error("cards broke") }] }).client, "u", "b")).rejects.toThrow("cards broke");
  });
  it("a failed result says how many ideas are missing; a passed one asks nothing more; that read failing is thrown", async () => {
    const done = (passed: boolean): Record<string, Reply[]> => ({ books: [ownBook], book_tests: [{ data: [{ id: "t", finished_at: "2026-12-03T10:00:00Z", passed }], error: null }] });
    const failed = fakeClient(done(false), overview({ learned: 7 }));
    expect(await loadTestPage(failed.client, "u", "b9")).toMatchObject({ kind: "result", passed: false, toGo: 1 });
    expect(failed.rpc).toHaveBeenCalledWith("book_test_overview", { p_book_id: "b9" });
    const passed = fakeClient(done(true), overview({ learned: 0 }));
    expect(await loadTestPage(passed.client, "u", "b")).not.toHaveProperty("toGo");
    expect(passed.rpc).not.toHaveBeenCalled();
    await expect(loadTestPage(fakeClient(done(false), { error: new Error("overview broke") }).client, "u", "b")).rejects.toThrow("overview broke");
  });
  it("nothing started, or the database file not applied", async () => {
    expect(await loadTestPage(fakeClient({ books: [ownBook], book_tests: [{ data: [], error: null }] }).client, "u", "b")).toEqual({ kind: "no_test" });
    expect(await loadTestPage(fakeClient({ books: [ownBook], book_tests: [{ error: { code: "42P01" } }] }).client, "u", "b")).toEqual({ kind: "not_set_up" });
  });
  it("mastered books: the first passed date of each, own and passed only", async () => {
    const f = fakeClient({ book_tests: [{ data: [{ book_id: "b", finished_at: "2026-02-02" }, { book_id: "b", finished_at: "2026-01-01" }], error: null }] });
    expect([...(await loadMasteredBooks(f.client, "user-1", ["b", "c"]))]).toEqual([["b", "2026-01-01"]]);
    expect(filters(f.calls, "book_tests")).toEqual([["user_id", "user-1"], ["passed", true]]);
    expect([...(await loadMasteredBooks(fakeClient({ book_tests: [{ error: { code: "PGRST205" } }] }).client, "u", ["b"]))]).toEqual([]);
  });
  it("a library of more than 200 books: every one is asked about, 200 at a time, and marked", async () => {
    const ids = Array.from({ length: 450 }, (_, i) => `b${i}`);
    const f = fakeClient({ book_tests: [{ data: [], error: null }, { data: [], error: null }, { data: [{ book_id: "b449", finished_at: "2026-01-01" }], error: null }] });
    expect([...(await loadMasteredBooks(f.client, "u", ids))]).toEqual([["b449", "2026-01-01"]]);
    const asked = f.calls.filter(([t, n, a]) => t === "book_tests" && n === "in" && a[0] === "book_id").map(([, , a]) => a[1] as string[]);
    expect(asked.map((a) => a.length)).toEqual([200, 200, 50]);
    expect(asked.flat()).toEqual(ids);
  });
});

describe("for the book page and the library", () => {
  beforeEach(() => {
    getProfile.mockResolvedValue({ timezone: "Asia/Dubai" });
  });
  it("a failed read is said on the book page, and the library is told it failed", async () => {
    requireUser.mockResolvedValue({ supabase: fakeClient({ book_tests: [{ error: new Error("boom") }] }, { error: new Error("boom") }).client, userId: "u" });
    expect(await loadBookTest("b")).toBe("failed");
    expect(await loadMasteredMarks(["b"])).toEqual({ mastered: new Map(), timeZone: "UTC", failed: true });
  });
  it("the library's marks carry the person's timezone; the database file not applied is not a failure", async () => {
    requireUser.mockResolvedValue({ supabase: fakeClient({ book_tests: [{ error: { code: "42P01" } }] }).client, userId: "u" });
    expect(await loadMasteredMarks(["b"])).toEqual({ mastered: new Map(), timeZone: "Asia/Dubai" });
  });
  it("carries the person's timezone", async () => {
    requireUser.mockResolvedValue({ supabase: fakeClient({}, overview()).client, userId: "u" });
    expect(await loadBookTest("b")).toMatchObject({ timeZone: "Asia/Dubai", state: { kind: "ready" } });
  });
});
