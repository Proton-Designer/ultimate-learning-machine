// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { PAGE_ROWS, REVIEW_CARDS_PER_READ, loadProgress } from "../load";

type Call = [string, string, unknown[]];
/** Each table answers through its own function of the call number; every filter is recorded with its table. */
function fakeClient(answers: Record<string, (n: number, inIds: string[]) => { data?: unknown; error?: unknown }>) {
  const calls: Call[] = [];
  const reads: Record<string, number> = {};
  const from = vi.fn((table: string) => {
    let ids: string[] = [];
    const b: Record<string, unknown> = {};
    for (const name of ["select", "eq", "neq", "or", "in", "order", "range"]) {
      b[name] = (...args: unknown[]) => {
        calls.push([table, name, args]);
        if (name === "in") ids = args[1] as string[];
        return b;
      };
    }
    b.then = (resolve: (v: unknown) => unknown) => {
      const n = (reads[table] = (reads[table] ?? 0) + 1) - 1;
      return Promise.resolve({ data: [], error: null, ...answers[table]?.(n, ids) }).then(resolve);
    };
    return b;
  });
  return { client: { from } as never, calls, reads };
}
const NOW = new Date("2026-12-01T12:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const card = (id: string, lesson: string, type = "free_recall") => ({ id, lesson_id: lesson, prompt_type: type });
const state = (card_id: string, over: Record<string, unknown> = {}) => ({ card_id, state: "review", stability: 10, difficulty: 5, due_at: ago(-5), reps: 3, lapses: 0, last_review_at: ago(2), learning_steps: 0, last_rating: 3, ...over });
const reviewsOf = (ids: string[]) => ids.flatMap((id) => [{ card_id: id, rating: 3, state_before: "review", reviewed_at: ago(2) }, { card_id: id, rating: 3, state_before: "new", reviewed_at: ago(6) }]);
const filters = (calls: Call[], table: string) => calls.filter(([t, n]) => t === table && ["eq", "neq", "or"].includes(n)).map(([, n, a]) => [n, ...a]);

describe("reading the progress", () => {
  it("puts cards, states, reviews and check-ins together, for the lessons asked", async () => {
    const { client } = fakeClient({
      cards: () => ({ data: [card("c1", "l1"), card("w1", "l1", "why"), card("c2", "l2"), card("c9", "other")] }),
      card_states: () => ({ data: [state("c1"), state("w1", { state: "learning" }), state("c9")] }),
      reviews: (_n, ids) => ({ data: reviewsOf(ids) }),
      lesson_promotions: () => ({ data: [{ lesson_id: "l3" }] }),
      lessons: () => ({ data: [{ id: "l1" }] }),
    });
    const out = await loadProgress(client, "user-1", ["l1", "l2", "l3"], NOW);
    expect([...out.keys()]).toEqual(["l1", "l2", "l3"]);
    expect(out.get("l1")).toMatchObject({ step: 3, canTry: false });
    expect(out.get("l2")).toMatchObject({ step: 0, canTry: true });
    expect(out.get("l3")).toMatchObject({ step: 4 });
  });
  it("every read asks for the person's own rows; the check-ins only for 'I do this now'", async () => {
    const { client, calls } = fakeClient({ cards: () => ({ data: [card("c1", "l1")] }), card_states: () => ({ data: [state("c1")] }), reviews: () => ({ data: [] }) });
    await loadProgress(client, "user-1", ["l1"], NOW);
    for (const table of ["cards", "card_states", "reviews", "lesson_promotions", "lessons"]) expect(filters(calls, table)).toContainEqual(["eq", "user_id", "user-1"]);
    expect(filters(calls, "card_states")).toContainEqual(["neq", "state", "new"]);
    expect(filters(calls, "lesson_promotions")).toContainEqual(["eq", "lesson_verdicts.verdict", "adopted"]);
    expect(filters(calls, "lessons")).toContainEqual(["eq", "status", "active"]);
  });
  it("reviews are read only for the asked lessons' cards that look recalled", async () => {
    const { client, calls } = fakeClient({
      cards: () => ({ data: [card("c1", "l1"), card("c2", "l1"), card("w", "l1", "why"), card("c9", "other")] }),
      card_states: () => ({ data: [state("c1"), state("c2", { state: "learning" }), state("w"), state("c9")] }),
    });
    await loadProgress(client, "u", ["l1"], NOW);
    expect(calls.filter(([t, n]) => t === "reviews" && n === "in").map(([, , a]) => a)).toEqual([["card_id", ["c1"]]]);
  });
  it("a fixed number of reads for many lessons: pages and groups of cards, never one per lesson", async () => {
    const n = 2500;
    const cards = Array.from({ length: n }, (_, i) => card(`c${i}`, `l${i}`));
    const page = <T,>(all: T[]) => (k: number) => ({ data: all.slice(k * PAGE_ROWS, (k + 1) * PAGE_ROWS) });
    const { client, reads } = fakeClient({ cards: page(cards), card_states: page(cards.map((c) => state(c.id))), reviews: (_k, ids) => ({ data: reviewsOf(ids) }) });
    const out = await loadProgress(client, "u", cards.map((c) => c.lesson_id), NOW);
    expect(out.size).toBe(n);
    expect([...out.values()].every((p) => p.step === 3)).toBe(true);
    expect(reads).toEqual({ cards: 3, card_states: 3, lesson_promotions: 1, lessons: 1, reviews: n / REVIEW_CARDS_PER_READ });
  });
  it("a long review history is read to the end", async () => {
    const filler = Array.from({ length: PAGE_ROWS }, (_, i) => ({ card_id: "c1", rating: 3, state_before: "learning", reviewed_at: ago(100 + i) }));
    const { client, reads } = fakeClient({
      cards: () => ({ data: [card("c1", "l1")] }),
      card_states: () => ({ data: [state("c1")] }),
      reviews: (k) => ({ data: k === 0 ? filler : reviewsOf(["c1"]) }),
    });
    expect((await loadProgress(client, "u", ["l1"], NOW)).get("l1")!.step).toBe(3);
    expect(reads.reviews).toBe(2);
  });
  it("no lessons: nothing is read", async () => {
    const { client, calls } = fakeClient({});
    expect((await loadProgress(client, "u", [], NOW)).size).toBe(0);
    expect(calls).toEqual([]);
  });
  it.each(["cards", "card_states", "reviews", "lesson_promotions", "lessons"])("a failed read of %s is a failure, not 'not started'", async (table) => {
    const answers: Parameters<typeof fakeClient>[0] = { cards: () => ({ data: [card("c1", "l1")] }), card_states: () => ({ data: [state("c1")] }) };
    answers[table] = () => ({ data: null, error: new Error(`boom ${table}`) });
    await expect(loadProgress(fakeClient(answers).client, "u", ["l1"], NOW)).rejects.toThrow(`boom ${table}`);
  });
});
