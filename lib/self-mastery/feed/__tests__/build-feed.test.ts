// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const fetchQueueEntries = vi.fn();
const hydrateQueueCards = vi.fn();
vi.mock("@/lib/self-mastery/session/build-session", () => ({
  fetchQueueEntries: (...args: unknown[]) => fetchQueueEntries(...args),
  hydrateQueueCards: (...args: unknown[]) => hydrateQueueCards(...args),
}));

import { buildFeed, CORE_ASKED, fetchFeedLessons, fetchFeedQuizzes, interleaveFeed, FEED_MAX_LESSONS, FEED_MAX_QUIZZES, QUIZ_EVERY, type FeedLesson, type FeedQuiz } from "../build-feed";

const lesson = (n: number): FeedLesson => ({ kind: "lesson", id: `l${n}`, title: `Lesson ${n}`, why: "why", action: "do", bookTitle: "Book" });
const quiz = (n: number): FeedQuiz => ({ kind: "quiz", cardId: `c${n}`, lessonId: `l${n}`, prompt: `Q${n}?` });
const label = (items: ReturnType<typeof interleaveFeed>) => items.map((i) => (i.kind === "lesson" ? i.id : i.cardId)).join(" ");

describe("interleaveFeed: every 3rd card is a question while both kinds are left", () => {
  it("the cadence is every 3rd card (more quick quizzes, December 2026)", () => {
    expect(QUIZ_EVERY).toBe(3);
  });
  it("two ideas, then a question, and again", () => {
    const out = interleaveFeed([1, 2, 3, 4, 5, 6].map(lesson), [1, 2].map(quiz));
    expect(label(out)).toBe("l1 l2 c1 l3 l4 c2 l5 l6");
  });
  it("with enough questions, positions 3, 6, 9 ... are all questions", () => {
    const out = interleaveFeed([1, 2, 3, 4, 5, 6, 7, 8].map(lesson), [1, 2, 3, 4].map(quiz));
    expect(out.map((i, at) => (i.kind === "quiz" ? at + 1 : null)).filter((n) => n !== null)).toEqual([3, 6, 9, 12]);
  });
  it("the rest of the questions follow when the ideas run out", () => {
    expect(label(interleaveFeed([1, 2].map(lesson), [1, 2, 3].map(quiz)))).toBe("l1 l2 c1 c2 c3");
  });
  it("the rest of the ideas follow when the questions run out", () => {
    expect(label(interleaveFeed([1, 2, 3, 4, 5].map(lesson), [1].map(quiz)))).toBe("l1 l2 c1 l3 l4 l5");
  });
  it("no questions: only ideas; nothing at all: empty", () => {
    expect(label(interleaveFeed([1, 2, 3].map(lesson), []))).toBe("l1 l2 l3");
    expect(interleaveFeed([], [])).toEqual([]);
  });
  it("a different rhythm can be given", () => {
    expect(label(interleaveFeed([1, 2, 3, 4].map(lesson), [1, 2].map(quiz), 2))).toBe("l1 c1 l2 c2 l3 l4");
  });
});

/** A stand-in for the Supabase query builder: records every call, answers with `result` when awaited. */
function fakeClient(result: { data: unknown; error: unknown }) {
  const calls: [string, unknown[]][] = [];
  const builder: Record<string, unknown> = {};
  for (const name of ["select", "eq", "not", "is", "or", "order", "limit", "range", "in"]) {
    builder[name] = (...args: unknown[]) => {
      calls.push([name, args]);
      return builder;
    };
  }
  builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  const from = vi.fn((table: string) => {
    calls.push(["from", [table]]);
    return builder;
  });
  return { client: { from } as never, calls };
}

describe("fetchFeedLessons: only the person's own selected lessons of ready, visible books", () => {
  const rows = [
    { id: "a", title: "A", mechanism: "m", action_template: "t", books: { title: "Book A" } },
    { id: "b", title: "B", mechanism: null, action_template: null, books: [{ title: "Book B" }] },
  ];
  it("asks for this person's rows, selected lessons (rank set), books not hidden and ready, in rank order, with a limit", async () => {
    const { client, calls } = fakeClient({ data: rows, error: null });
    await fetchFeedLessons(client, "user-1");
    expect(calls).toContainEqual(["from", ["lessons"]]);
    expect(calls).toContainEqual(["eq", ["user_id", "user-1"]]);
    expect(calls).toContainEqual(["not", ["rank", "is", null]]);
    expect(calls).toContainEqual(["eq", ["status", "active"]]);
    expect(calls).toContainEqual(["is", ["hidden_at", null]]);
    expect(calls).toContainEqual(["is", ["books.deleted_at", null]]);
    expect(calls).toContainEqual(["eq", ["books.status", "ready"]]);
    expect(calls).toContainEqual(["or", [`reader_source_url.is.null,reader_source_url.neq."ulm:training"`, { referencedTable: "books" }]]);
    expect(calls).toContainEqual(["order", ["rank", { ascending: true }]]);
    expect(calls).toContainEqual(["limit", [FEED_MAX_LESSONS]]);
  });
  it("maps rows to ideas (the book may come back as an object or a one-item list) and keeps missing text as null", async () => {
    const { client } = fakeClient({ data: rows, error: null });
    expect(await fetchFeedLessons(client, "user-1")).toEqual([
      { kind: "lesson", id: "a", title: "A", why: "m", action: "t", bookTitle: "Book A" },
      { kind: "lesson", id: "b", title: "B", why: null, action: null, bookTitle: "Book B" },
    ]);
  });
  it("throws the database error (the page shows the shared error screen, never raw text)", async () => {
    const { client } = fakeClient({ data: null, error: new Error("boom") });
    await expect(fetchFeedLessons(client, "user-1")).rejects.toThrow("boom");
  });
});

describe("fetchFeedQuizzes: cards that are due now, prompts only", () => {
  it("asks the review queue for due cards and NO new ones, and keeps the entries that are due cards: its first card (\"warm_up\", the strongest due card) and the \"due\" ones, never a \"new\" one", async () => {
    fetchQueueEntries.mockResolvedValueOnce([
      { cardId: "c1", bookId: "b", queuePosition: 1, reason: "warm_up" },
      { cardId: "c2", bookId: "b", queuePosition: 2, reason: "due" },
      { cardId: "c3", bookId: "b", queuePosition: 3, reason: "new" },
    ]);
    // even if a card row ever came back with its answer, the feed passes on only the four fields below
    hydrateQueueCards.mockImplementationOnce(async (_c: unknown, entries: { cardId: string }[]) => entries.map((e) => ({ id: e.cardId, lessonId: `l-${e.cardId}`, bookId: "b", promptType: "free_recall", prompt: `Prompt ${e.cardId}`, answer: "SECRET", reason: "due", queuePosition: 2 })));
    const out = await fetchFeedQuizzes({} as never);
    expect(fetchQueueEntries).toHaveBeenLastCalledWith(expect.anything(), { limitDue: FEED_MAX_QUIZZES, limitNew: 0 });
    expect(hydrateQueueCards).toHaveBeenLastCalledWith(expect.anything(), [
      { cardId: "c1", bookId: "b", queuePosition: 1, reason: "warm_up" },
      { cardId: "c2", bookId: "b", queuePosition: 2, reason: "due" },
    ]);
    expect(out.map((q) => q.cardId)).toEqual(["c1", "c2"]);
    expect(JSON.stringify(out)).not.toMatch(/answer|SECRET/i);
    expect(Object.keys(out[0]).sort()).toEqual(["cardId", "kind", "lessonId", "prompt"]);
  });
  it("no entries: no questions (the cards are not even fetched)", async () => {
    fetchQueueEntries.mockResolvedValueOnce([]);
    hydrateQueueCards.mockClear();
    hydrateQueueCards.mockResolvedValueOnce([]);
    expect(await fetchFeedQuizzes({} as never)).toEqual([]);
  });
});

describe("buildFeed", () => {
  it("puts the questions among the ideas", async () => {
    const lessons = Array.from({ length: 4 }, (_, i) => ({ id: `l${i + 1}`, title: `T${i + 1}`, mechanism: null, action_template: null, books: { title: "B" } }));
    const { client } = fakeClient({ data: lessons, error: null });
    fetchQueueEntries.mockResolvedValueOnce([{ cardId: "c1", bookId: "b", queuePosition: 1, reason: "due" }]);
    hydrateQueueCards.mockResolvedValueOnce([{ id: "c1", lessonId: "l1", bookId: "b", promptType: "free_recall", prompt: "Q?", reason: "due", queuePosition: 1 }]);
    const items = await buildFeed(client, "user-1");
    expect(items.map((i) => i.kind)).toEqual(["lesson", "lesson", "quiz", "lesson", "lesson"]);
  });
});

describe("the quote of a short idea", () => {
  const words = (n: number) => `Word ${Array(n - 1).fill("word").join(" ")}.`;
  it("the swipe feed reads it and shows it on short cards only", async () => {
    const row = (id: string, mechanism: string) => ({ id, book_id: "b", title: id, mechanism, action_template: null, provenance_quote: "The book says so.", books: { title: "B" } });
    const { client, calls } = fakeClient({ data: [row("short", words(20)), row("middle", words(150)), row("long", `${words(150)} ${words(150)}`)], error: null });
    fetchQueueEntries.mockResolvedValueOnce([]);
    hydrateQueueCards.mockResolvedValueOnce([]);
    const items = (await buildFeed(client, "user-1")) as FeedLesson[];
    expect(Object.fromEntries(items.map((i) => [i.id, [i.quote, i.shortened]]))).toEqual({ short: ["The book says so.", undefined], middle: [undefined, undefined], long: [undefined, true] });
    expect(calls.filter(([m, args]) => m === "select" && String(args[0]).includes("provenance_quote"))).toHaveLength(1);
  });
  it("the offline download doesn't ask for it", async () => {
    const { client, calls } = fakeClient({ data: [], error: null });
    await fetchFeedLessons(client, "user-1");
    expect(JSON.stringify(calls)).not.toContain("provenance_quote");
    expect(JSON.stringify(calls)).not.toContain("ai_example");
  });
});

describe("core ideas first in the feed", () => {
  /** Answers the query by name ("in") with `named`, the plain one with `plain`. */
  function two(named: unknown[], plain: unknown[]) {
    const ins: unknown[][] = [];
    const client = {
      from() {
        let byName = false;
        const b: Record<string, unknown> = {};
        for (const m of ["select", "eq", "not", "is", "or", "order", "limit"]) b[m] = () => b;
        b.in = (...a: unknown[]) => ((byName = true), ins.push(a), b);
        b.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: byName ? named : plain, error: null }).then(ok);
        return b;
      },
    };
    return { client: client as never, ins };
  }
  const row = (id: string) => ({ id, title: id, mechanism: null, action_template: null, books: { title: "B" } });
  const rankings = (tiers: [string, "core" | "useful" | "nice"][]) => ({ books: new Set(["b"]), tiers: new Map(tiers) });

  it("asks for the core ones by name, puts them first, nice to know last, none twice", async () => {
    const f = two([row("far-down")], [row("n"), row("plain"), row("far-down"), row("u")]);
    const out = await fetchFeedLessons(f.client, "u1", rankings([["far-down", "core"], ["n", "nice"], ["u", "useful"]]));
    expect(out.map((l) => l.id)).toEqual(["far-down", "plain", "u", "n"]);
    expect(f.ins).toEqual([["id", ["far-down"]]]);
  });
  it("without a ranking it is the usual order, in one read", async () => {
    const f = two([], [row("a"), row("b")]);
    expect((await fetchFeedLessons(f.client, "u1")).map((l) => l.id)).toEqual(["a", "b"]);
    expect(f.ins).toEqual([]);
  });
  it("still holds no more than the feed takes, and names at most so many", async () => {
    const many = Array.from({ length: FEED_MAX_LESSONS }, (_, i) => row(`p${i}`));
    const f = two([row("c0")], many);
    const out = await fetchFeedLessons(f.client, "u1", rankings(Array.from({ length: CORE_ASKED + 20 }, (_, i) => [`c${i}`, "core"] as [string, "core"])));
    expect(out).toHaveLength(FEED_MAX_LESSONS);
    expect(out[0]!.id).toBe("c0");
    expect((f.ins[0]![1] as string[]).length).toBe(CORE_ASKED);
  });
});

describe("foundations in the feed", () => {
  function plain(rows: unknown[]) {
    const client = {
      from() {
        const b: Record<string, unknown> = {};
        for (const m of ["select", "eq", "not", "is", "or", "order", "limit"]) b[m] = () => b;
        b.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok);
        return b;
      },
    };
    return client as never;
  }
  const row = (id: string) => ({ id, title: id, mechanism: null, action_template: null, books: { title: "B" } });

  it("an idea comes after what it builds on; the rest keep their turn", async () => {
    const out = await fetchFeedLessons(plain([row("a"), row("b"), row("c")]), "u1", undefined, new Map([["a", ["c"]]]));
    expect(out.map((l) => l.id)).toEqual(["c", "a", "b"]);
  });

  it("the order is set before the cut, so a foundation read beyond it is brought forward", async () => {
    const rows = Array.from({ length: FEED_MAX_LESSONS + 1 }, (_, i) => row(`p${i}`));
    const out = await fetchFeedLessons(plain(rows), "u1", undefined, new Map([["p0", [`p${FEED_MAX_LESSONS}`]]]));
    expect(out).toHaveLength(FEED_MAX_LESSONS);
    expect(out.slice(0, 2).map((l) => l.id)).toEqual([`p${FEED_MAX_LESSONS}`, "p0"]);
  });
});

describe("the example of a short idea", () => {
  const words = (n: number) => `Word ${Array(n - 1).fill("word").join(" ")}.`;
  const row = (id: string, mechanism: string) => ({ id, book_id: "b", title: id, mechanism, action_template: null, provenance_quote: "The book says so.", books: { title: "B" } });
  const rows = [row("short", words(20)), row("middle", words(150)), row("long", `${words(150)} ${words(150)}`)];
  /** The examples are read apart from the cards, so the stand-in answers that one read on its own. */
  function swipeClient(examples: { data: unknown; error: unknown }) {
    const asked: [string, unknown[]][][] = [];
    const from = () => {
      const calls: [string, unknown[]][] = [];
      asked.push(calls);
      const builder: Record<string, unknown> = {};
      for (const name of ["select", "eq", "not", "is", "or", "order", "limit", "range", "in"]) builder[name] = (...args: unknown[]) => (calls.push([name, args]), builder);
      builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(calls.some(([m, a]) => m === "select" && a[0] === "id, ai_example") ? examples : { data: rows, error: null }).then(resolve);
      return builder;
    };
    return { client: { from } as never, asked };
  }
  async function feed(examples: { data: unknown; error: unknown }) {
    const { client, asked } = swipeClient(examples);
    fetchQueueEntries.mockResolvedValueOnce([]);
    hydrateQueueCards.mockResolvedValueOnce([]);
    return { items: (await buildFeed(client, "user-1")) as FeedLesson[], asked };
  }
  const shown = (items: FeedLesson[]) => Object.fromEntries(items.map((i) => [i.id, i.example]));

  it("on short cards only, read for the person's own ideas on this visit", async () => {
    const { items, asked } = await feed({ data: rows.map((r) => ({ id: r.id, ai_example: `A baker, ${r.id}.` })), error: null });
    expect(shown(items)).toEqual({ short: "A baker, short.", middle: undefined, long: undefined });
    const read = asked.find((calls) => calls.some(([m, a]) => m === "select" && a[0] === "id, ai_example"))!;
    expect(read).toContainEqual(["eq", ["user_id", "user-1"]]);
    expect(read).toContainEqual(["in", ["id", ["short", "middle", "long"]]]);
  });
  it("examples that can't be read leave the feed as it was", async () => {
    const { items } = await feed({ data: null, error: { code: "42703", message: "no column" } });
    expect(items.map((i) => [i.id, i.quote, i.example])).toEqual([["short", "The book says so.", undefined], ["middle", undefined, undefined], ["long", undefined, undefined]]);
  });
});

describe("the idea on a swipe card", () => {
  it("is read for the swipe feed and put on its card; the offline download doesn't ask for it", async () => {
    const rows = [{ id: "a", book_id: "b", title: "T", core_claim: "Small gains add up.", mechanism: "Because.", action_template: null, provenance_quote: "q.", books: { title: "B" } }];
    const swipe = fakeClient({ data: rows, error: null });
    fetchQueueEntries.mockResolvedValueOnce([]);
    hydrateQueueCards.mockResolvedValueOnce([]);
    const items = (await buildFeed(swipe.client, "user-1")) as FeedLesson[];
    expect(items[0]!.idea).toBe("Small gains add up.");
    expect(swipe.calls.some(([m, a]) => m === "select" && String(a[0]).includes("core_claim"))).toBe(true);
    const offline = fakeClient({ data: [], error: null });
    await fetchFeedLessons(offline.client, "user-1");
    expect(JSON.stringify(offline.calls)).not.toContain("core_claim");
  });
});
