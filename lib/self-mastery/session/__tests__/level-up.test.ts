import { describe, expect, it, vi } from "vitest";
import { fetchHeldCardIds, PAGE_ROWS } from "../level-up";
import { buildTodaysSession, countIntroducibleNewCards, fetchSessionQueue } from "../build-session";
import type { QueueReason } from "../types";

vi.mock("@/lib/self-mastery/fsrs-tuning", () => ({ getUserFsrsWeights: vi.fn(async () => undefined) }));

interface Row {
  card_id: string;
  user_id: string;
  state: "new" | "learning" | "review";
  last_rating: number | null;
  cards: { lesson_id: string; prompt_type: string; suspended_at: string | null; lessons: { hidden_at: string | null } };
  books: { deleted_at: string | null };
}

function card(card_id: string, lesson: string, type: string, over: Partial<{ user: string; state: Row["state"]; rating: number | null; paused: boolean; hidden: boolean }> = {}): Row {
  return {
    card_id,
    user_id: over.user ?? "u1",
    state: over.state ?? (over.rating ? "learning" : "new"),
    last_rating: over.rating ?? null,
    cards: { lesson_id: lesson, prompt_type: type, suspended_at: over.paused ? "2026-01-01T00:00:00Z" : null, lessons: { hidden_at: null } },
    books: { deleted_at: over.hidden ? "2026-01-01T00:00:00Z" : null },
  };
}

type Entry = { card_id: string; reason: QueueReason };

/** A small stand-in database that really applies the filters it is given, one page of at most 1000 rows at a time. */
function database(rows: Row[], queue: (limitNew: number) => Entry[] = () => [], opts: { failOn?: number } = {}) {
  const asked: { p_limit_due: number; p_limit_new: number }[] = [];
  let reads = 0;
  const value = (row: unknown, path: string) => path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], row);
  const from = vi.fn((table: string) => {
    const filters: ((r: unknown) => boolean)[] = [];
    let range: [number, number] = [0, PAGE_ROWS - 1];
    let counting = false;
    let sortBy = "";
    const source = (): unknown[] => {
      if (table === "card_states") return rows;
      if (table === "cards") return rows.map((r) => ({ id: r.card_id, lesson_id: r.cards.lesson_id, prompt_type: r.cards.prompt_type, prompt: `prompt ${r.card_id}` }));
      if (table === "user_settings") return [{ user_id: "u1", session_target_minutes: 10, daily_new_limit: 3, ai_grading_enabled: false, desired_retention: 0.9 }];
      return [];
    };
    const run = () => {
      if (table === "card_states" && opts.failOn === ++reads) return { data: null, count: null, error: new Error("read failed") };
      const found = source().filter((r) => filters.every((f) => f(r)));
      if (sortBy) found.sort((a, b) => String(value(a, sortBy)).localeCompare(String(value(b, sortBy))));
      return { data: counting ? null : found.slice(range[0], Math.min(range[1] + 1, range[0] + PAGE_ROWS)), count: found.length, error: null };
    };
    const chain: Record<string, unknown> = {
      select: (_c: string, o?: { head?: boolean }) => ((counting = !!o?.head), chain),
      eq: (c: string, v: unknown) => (c === "user_id" || table === "card_states" ? filters.push((r) => value(r, c) === v) : 0, chain),
      neq: (c: string, v: unknown) => (filters.push((r) => value(r, c) !== v), chain),
      is: (c: string, v: unknown) => (filters.push((r) => value(r, c) === v), chain),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(value(r, c))), chain),
      lte: () => (filters.push(() => false), chain), // nothing is due in these tests
      gte: () => chain,
      lt: () => chain,
      limit: () => chain,
      order: (c: string) => ((sortBy = c), chain),
      range: (a: number, b: number) => ((range = [a, b]), chain),
      or: (text: string) => {
        const parts = text.split(",").map((p) => p.split("."));
        filters.push((r) =>
          parts.some(([col, op, v]) => {
            const x = value(r, col!) as number | null;
            if (op === "is" && v === "null") return x === null;
            if (op === "lt") return x !== null && x < Number(v);
            throw new Error(`unknown filter ${op}`);
          })
        );
        return chain;
      },
      update: () => chain,
      single: async () => ({ data: table === "study_sessions" ? { study_methods: [] } : (run().data?.[0] ?? null), error: null }),
      then: (resolve: (v: ReturnType<typeof run>) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return chain;
  });
  const rpc = vi.fn(async (fn: string, args: { p_limit_due: number; p_limit_new: number }) => {
    if (fn === "start_session") return { data: { id: "s1", user_id: "u1", local_date: "2026-09-14", started_at: "2026-09-14T00:00:00Z", ended_at: null }, error: null };
    asked.push(args);
    return { data: queue(args.p_limit_new).map((e, i) => ({ card_id: e.card_id, book_id: "b1", queue_position: i, reason: e.reason })), error: null };
  });
  return { client: { from, rpc } as unknown as Parameters<typeof fetchSessionQueue>[0], asked, reads: () => reads };
}

const held = async (rows: Row[]) => [...(await fetchHeldCardIds(database(rows).client, "u1"))].sort();

describe("which why and scenario questions must wait", () => {
  const lesson = (recall: number | null, why: number | null) => [card("r", "L", "free_recall", { rating: recall }), card("w", "L", "why", { rating: why }), card("s", "L", "application")];

  it.each<[string, number | null, number | null, string[]]>([
    ["nothing answered: the why and the scenario", null, null, ["s", "w"]],
    ["recall good, why not answered: the scenario", 3, null, ["s"]],
    ["recall good, why forgotten: the scenario", 3, 1, ["s"]],
    ["recall hard, why easy (already begun, so never held): the scenario", 2, 4, ["s"]],
  ])("waits: %s", async (_n, recall, why, waiting) => {
    expect(await held(lesson(recall, why))).toEqual(waiting);
  });

  it.each<[string, number | null, string[]]>([
    ["not answered", null, ["w"]],
    ["forgotten", 1, ["w"]],
    ["hard", 2, ["w"]],
    ["good", 3, []],
    ["easy", 4, []],
  ])("a new why question and its recall: %s", async (_n, recall, waiting) => {
    expect(await held([card("r", "L", "free_recall", { rating: recall }), card("w", "L", "why")])).toEqual(waiting);
  });

  it("every recall card of the lesson must have gone well, a fill-in-the-blank one too", async () => {
    expect(await held([card("r", "L", "free_recall", { rating: 3 }), card("c", "L", "cloze", { rating: 2 }), card("w", "L", "why")])).toEqual(["w"]);
  });

  it("a why question does not wait without a recall card, or when it is paused; one already begun is never held", async () => {
    expect(await held([card("w", "L", "why")])).toEqual([]);
    expect(await held([card("r", "L", "free_recall", { paused: true }), card("w", "L", "why")])).toEqual([]);
    expect(await held([card("r", "L", "free_recall", { rating: 1 }), card("w", "L", "why", { state: "review", rating: 1 })])).toEqual([]);
    // the scenario still waits for the why of a lesson without recall
    expect(await held([card("w", "L", "why"), card("s", "L", "application")])).toEqual(["s"]);
  });

  it("paused, hidden and other people's why questions are not listed, and another person's recall never releases one", async () => {
    expect(await held([card("r", "L", "free_recall"), card("paused", "L", "why", { paused: true }), card("hidden", "L", "why", { hidden: true }), card("theirs", "L", "why", { user: "u2" })])).toEqual([]);
    expect(await held([card("r", "L", "free_recall"), card("x", "L", "free_recall", { user: "u2", rating: 4 }), card("w", "L", "why")])).toEqual(["w"]);
  });

  it.each<[number, number]>([
    [3, 3],
    [4, 3],
    [4, 4],
  ])("starts once recall (%i) and why (%i) went well", async (recall, why) => {
    expect(await held(lesson(recall, why))).toEqual([]);
  });

  it("a fill-in-the-blank card counts as recall", async () => {
    expect(await held([card("c", "L", "cloze", { rating: 1 }), card("s", "L", "application")])).toEqual(["s"]);
  });

  it("nothing to wait for: a lesson with no recall or why card, or only paused ones", async () => {
    expect(await held([card("s", "L", "application")])).toEqual([]);
    expect(await held([card("r", "L", "free_recall", { paused: true }), card("s", "L", "application")])).toEqual([]);
  });

  it("only the lesson's own cards decide; another scenario card is not a first step", async () => {
    expect(await held([card("r1", "L1", "free_recall", { rating: 3 }), card("s1", "L1", "application"), card("s1b", "L1", "application"), card("r2", "L2", "free_recall"), card("s2", "L2", "application")])).toEqual(["s2"]);
  });

  it("a scenario card already started keeps its own schedule; paused, hidden and other people's cards are not listed", async () => {
    expect(
      await held([
        card("r", "L", "free_recall"),
        card("started", "L", "application", { state: "review", rating: 3 }),
        card("paused", "L", "application", { paused: true }),
        card("hidden", "L", "application", { hidden: true }),
        card("theirs", "L", "application", { user: "u2" }),
      ])
    ).toEqual([]);
  });

  it("another person's good answers never release a card, and theirs never block", async () => {
    expect(await held([card("r", "L", "free_recall"), card("x", "L", "free_recall", { user: "u2", rating: 4 }), card("s", "L", "application")])).toEqual(["s"]);
    expect(await held([card("r", "L", "free_recall", { rating: 3 }), card("x", "L", "free_recall", { user: "u2" }), card("s", "L", "application")])).toEqual([]);
  });

  it("reads every page when there are more cards than one answer holds", async () => {
    const rows = Array.from({ length: PAGE_ROWS + 5 }, (_, i) => [card(`r${String(i).padStart(5, "0")}`, `L${i}`, "free_recall"), card(`s${String(i).padStart(5, "0")}`, `L${i}`, "application")]).flat();
    expect((await fetchHeldCardIds(database(rows).client, "u1")).size).toBe(PAGE_ROWS + 5);
  });

  it("no new why or scenario card: one read, nothing else", async () => {
    const db = database([card("r", "L", "free_recall")]);
    expect((await fetchHeldCardIds(db.client, "u1")).size).toBe(0);
    expect(db.reads()).toBe(1);
  });

  it.each([1, 2])("a failed read (number %i) is an error, never 'nothing waits'", async (failOn) => {
    await expect(fetchHeldCardIds(database(lesson(null, null), () => [], { failOn }).client, "u1")).rejects.toThrow("read failed");
  });
});

describe("a waiting why question is left out of the session and of the count alike", () => {
  const rows = [card("r", "L", "free_recall"), card("w", "L", "why"), card("r2", "M", "free_recall", { rating: 3 }), card("w2", "M", "why")];
  const order: Entry[] = ["w", "r", "w2"].map((card_id): Entry => ({ card_id, reason: "new" }));

  it("the queue is asked for one more, and only the why whose recall went well is served", async () => {
    const db = database(rows, () => order);
    expect((await fetchSessionQueue(db.client, "u1", { limitDue: 0, limitNew: 2 })).map((e) => e.cardId)).toEqual(["r", "w2"]);
    expect(db.asked).toEqual([{ p_limit_due: 0, p_limit_new: 3 }]);
  });

  it("the count says the same", async () => {
    expect(await countIntroducibleNewCards(database(rows).client, "u1")).toBe(2);
  });
});

describe("the session and the count leave waiting scenario cards out", () => {
  const dueCards = ["d1", "d2"].map((id) => card(id, `D${id}`, "free_recall", { state: "review", rating: 3 }));
  const rows = [...dueCards, card("r", "L", "free_recall"), card("s1", "L", "application"), card("s2", "L", "application"), card("n1", "M", "free_recall"), card("n2", "N", "free_recall"), card("n3", "O", "free_recall")];
  const order: Entry[] = [
    { card_id: "d1", reason: "warm_up" },
    { card_id: "d2", reason: "due" },
    ...["s1", "s2", "r", "n1", "n2", "n3"].map((card_id): Entry => ({ card_id, reason: "new" })),
  ];
  const queue = (limitNew: number) => order.filter((e, i) => e.reason !== "new" || i - 2 < limitNew);

  it("asks the queue for that many more new cards, drops the waiting ones and keeps the person's limit", async () => {
    const db = database(rows, queue);
    const got = await fetchSessionQueue(db.client, "u1", { limitDue: 2, limitNew: 3 });
    expect(db.asked).toEqual([{ p_limit_due: 2, p_limit_new: 5 }]);
    expect(got.map((e) => e.cardId)).toEqual(["d1", "d2", "r", "n1", "n2"]);
  });

  it("a database that hands out more than asked still never exceeds the person's limit", async () => {
    const db = database(rows, () => order);
    expect((await fetchSessionQueue(db.client, "u1", { limitDue: 2, limitNew: 1 })).map((e) => e.cardId)).toEqual(["d1", "d2", "r"]);
  });

  it("never asks for more than one database answer holds", async () => {
    const many = [card("r", "L", "free_recall"), ...Array.from({ length: PAGE_ROWS }, (_, i) => card(`s${i}`, "L", "application"))];
    const db = database(many);
    await fetchSessionQueue(db.client, "u1", { limitDue: 0, limitNew: 5 });
    expect(db.asked).toEqual([{ p_limit_due: 0, p_limit_new: PAGE_ROWS }]);
  });

  it("no new cards allowed today: none asked for, nothing extra read", async () => {
    const db = database(rows, queue);
    await fetchSessionQueue(db.client, "u1", { limitDue: 2, limitNew: 0 });
    expect(db.asked).toEqual([{ p_limit_due: 2, p_limit_new: 0 }]);
    expect(db.reads()).toBe(0);
  });

  it("the count of new cards ready to start leaves the waiting ones out", async () => {
    expect(await countIntroducibleNewCards(database(rows).client, "u1")).toBe(4);
  });

  it("the session built for the day contains no waiting scenario card", async () => {
    const db = database(rows, queue);
    const built = await buildTodaysSession(db.client as Parameters<typeof buildTodaysSession>[0], { userId: "u1", localDate: "2026-09-14", timezone: "UTC", now: new Date("2026-09-14T12:00:00Z") });
    const ids = [...built.plan.warmUp, ...built.plan.due, ...built.plan.fresh, ...(built.plan.closer ? [built.plan.closer] : [])].map((c) => c.id);
    expect(ids).toContain("r");
    expect(ids).not.toContain("s1");
    expect(ids).not.toContain("s2");
  });
});
