// Saving ratings given without internet, on the server: the time bounds, once-only, and what is final.
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchCardState = vi.fn();
vi.mock("@/lib/self-mastery/session/build-session", () => ({ fetchCardState: (...a: unknown[]) => fetchCardState(...a), loadSessionSettings: async () => ({ desiredRetention: 0.9 }) }));
vi.mock("@/lib/self-mastery/fsrs-tuning", () => ({ getUserFsrsWeights: async () => null }));
import { computeNextState, getScheduler, toFsrsCard, toRpcNextState } from "@/lib/self-mastery/fsrs-scheduler";
import { practisedAt, saveKeptRatings } from "../save-ratings";

const NOW = new Date("2026-12-03T12:00:00.000Z");
const DAY = 86_400;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sent = (n: number, extra: Record<string, unknown> = {}) => ({ id: id(n), card: id(100 + n), rating: 3, ago: 3600, elapsed: 5000, downloadedAt: "2026-12-01T00:00:00.000Z", ...extra });
const fresh = { stability: null, difficulty: null, dueAt: "2026-12-01T00:00:00Z", reps: 0, lapses: 0, state: "new", lastReviewAt: null, learningSteps: 0 };

type Answer = { data?: unknown; error?: { code?: string; message: string } | null };
function client(opts: { saved?: Answer; rpc?: Answer[] } = {}) {
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => opts.rpc?.shift() ?? { data: "saved", error: null });
  const asked: [string, unknown][] = [];
  const from = vi.fn((table: string) => {
    const q = {
      upsert: async () => ({ error: null }),
      select: () => q,
      eq: (c: string, v: unknown) => (asked.push([`${table}.${c}`, v]), q),
      limit: async () => opts.saved ?? { data: [], error: null },
    };
    return q;
  });
  return { c: { from, rpc } as never, rpc, asked };
}
const run = (c: never, list: unknown[]) => saveKeptRatings(c, "me", list, () => NOW);

beforeEach(() => {
  fetchCardState.mockReset().mockResolvedValue(fresh);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("when a rating was practised", () => {
  const at = (ago: number, downloadedAt = "2026-10-01T00:00:00Z") => practisedAt({ ago, downloadedAt }, NOW);
  it("counts back from the server's clock", () => {
    expect(at(3600)).toEqual(new Date("2026-12-03T11:00:00.000Z"));
  });
  it("is never in the future: a small step of the browser's clock is now, a large one is refused", () => {
    expect(at(-1)).toEqual(NOW);
    expect(at(-300)).toEqual(NOW);
    expect(at(-301)).toBe("bad_time");
  });
  it("is at most 30 days ago", () => {
    expect(at(30 * DAY)).toEqual(new Date(NOW.getTime() - 30 * DAY * 1000));
    expect(at(30 * DAY + 1)).toBe("too_old");
  });
  it("is not before the download it was practised in", () => {
    const downloadedAt = "2026-12-03T11:00:00Z";
    expect(at(3600 + 300, downloadedAt)).toEqual(new Date("2026-12-03T10:55:00.000Z"));
    expect(at(3600 + 301, downloadedAt)).toBe("bad_time");
    // a download "from the future" can hold nothing
    expect(at(0, "2026-12-04T00:00:00Z")).toBe("bad_time");
  });
});

describe("saving kept ratings", () => {
  it("computes the next date on the server as of the practice, and sends the id made at the press", async () => {
    const { c, rpc, asked } = client();
    expect(await run(c, [sent(1, { due_at: "2099-01-01T00:00:00Z", next: { reps: 99 } })])).toEqual({ results: [{ id: id(1), outcome: "saved" }], stopped: null });
    const [name, args] = rpc.mock.calls[0]!;
    expect(name).toBe("submit_offline_review");
    expect(args).toMatchObject({ p_practice_id: id(1), p_card_id: id(101), p_rating: 3, p_elapsed_ms: 5000, p_reviewed_at: "2026-12-03T11:00:00.000Z" });
    const next = args.p_next_state as { reps: number; due_at: string };
    expect(next.reps).toBe(1);
    expect(Date.parse(next.due_at)).toBeGreaterThan(Date.parse("2026-12-03T11:00:00Z"));
    expect(next.due_at.startsWith("2099")).toBe(false);
    const at = new Date("2026-12-03T11:00:00.000Z");
    expect(next).toEqual(toRpcNextState(computeNextState(getScheduler(0.9, null), toFsrsCard(fresh as never, at), 3, at).card));
    expect(asked).toContainEqual(["reviews.user_id", "me"]);
    expect(asked).toContainEqual(["reviews.practice_id", id(1)]);
  });
  it("a rating saved before is 'already', whatever has happened since; nothing is written", async () => {
    const { c, rpc } = client({ saved: { data: [{ id: "x" }], error: null } });
    expect((await run(c, [sent(1, { ago: 400 * DAY })])).results).toEqual([{ id: id(1), outcome: "already" }]);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("out of bounds is answered without asking the database to write", async () => {
    const { c, rpc } = client();
    expect((await run(c, [sent(1, { ago: -3600 }), sent(2, { ago: 31 * DAY })])).results).toEqual([
      { id: id(2), outcome: "too_old" },
      { id: id(1), outcome: "bad_time" },
    ]);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("a card reviewed at or after the practice is left alone; one that is gone is said", async () => {
    const { c, rpc } = client();
    fetchCardState.mockResolvedValueOnce({ ...fresh, lastReviewAt: "2026-12-03T11:00:00Z", state: "review", stability: 3, difficulty: 5, reps: 2 }).mockResolvedValueOnce(null);
    expect((await run(c, [sent(1), sent(2, { ago: 10 })])).results).toEqual([
      { id: id(1), outcome: "reviewed_since" },
      { id: id(2), outcome: "gone" },
    ]);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("passes on what the database answers", async () => {
    const { c } = client({ rpc: [{ data: "paused", error: null }] });
    expect((await run(c, [sent(1)])).results).toEqual([{ id: id(1), outcome: "paused" }]);
  });
  it("goes oldest first", async () => {
    const { c, rpc } = client();
    await run(c, [sent(1, { ago: 10 }), sent(2, { ago: 5000 }), sent(3, { ago: 100 })]);
    expect(rpc.mock.calls.map((call) => call[1].p_practice_id)).toEqual([id(2), id(3), id(1)]);
  });
  it.each([
    ["the column", { saved: { data: null, error: { code: "42703", message: "no column" } } }],
    ["the column, as the gateway says it", { saved: { data: null, error: { code: "PGRST204", message: "no column" } } }],
    ["the function", { rpc: [{ error: { code: "PGRST202", message: "no function" } }] }],
    ["the function, as the database says it", { rpc: [{ error: { code: "42883", message: "no function" } }] }],
  ])("before the database file is applied (%s is missing), they stay", async (_what, opts) => {
    const { c } = client(opts as never);
    expect(await run(c, [sent(1), sent(2)])).toEqual({ results: [], stopped: "not_set_up" });
  });
  it("another review of the card in between: tries once more from the new numbers", async () => {
    const clash = { error: { code: "P0001", message: "submit_offline_review: reps must increase by exactly 1 (was 1, proposed 1)" } };
    const once = client({ rpc: [clash] });
    expect((await run(once.c, [sent(1)])).results).toEqual([{ id: id(1), outcome: "saved" }]);
    expect(once.rpc).toHaveBeenCalledTimes(2);
    const twice = client({ rpc: [clash, clash] });
    expect(await run(twice.c, [sent(1)])).toEqual({ results: [], stopped: "failed" });
    expect(twice.rpc).toHaveBeenCalledTimes(2);
  });
  it("a failure keeps the rest and what was answered before it stands", async () => {
    const { c } = client({ rpc: [{ data: "saved", error: null }, { error: { code: "08006", message: "gone away" } }] });
    expect(await run(c, [sent(1, { ago: 20 }), sent(2, { ago: 10 })])).toEqual({ results: [{ id: id(1), outcome: "saved" }], stopped: "failed" });
  });
  it("an answer it doesn't know is a failure, not a final one", async () => {
    const { c } = client({ rpc: [{ data: "something", error: null }] });
    expect(await run(c, [sent(1)])).toEqual({ results: [], stopped: "failed" });
  });
  it("one that can never be read is answered so that it doesn't stay for ever; one without an id is ignored", async () => {
    const { c, rpc } = client();
    expect(await run(c, [{ id: "not-a-uuid", rating: 9 }, { rating: 3 }, 7])).toEqual({ results: [{ id: "not-a-uuid", outcome: "bad_time" }], stopped: null });
    expect(rpc).not.toHaveBeenCalled();
  });
});
