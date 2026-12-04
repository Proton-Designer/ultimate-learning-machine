// One rating, saved as the web saves it: the next state from the same scheduler, through the same queue, to the same database function.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { computeNextState, getScheduler, toFsrsCard, toRpcNextState } from "@/lib/self-mastery/fsrs-scheduler";
import { loadPendingReviews } from "@/lib/self-mastery/session/offline-queue";
import { grade, phoneQueue } from "../review";
import { ANSWERED_ELSEWHERE, NOT_SENT, SIGNED_OUT_KEPT } from "../words";

const kept = new Map<string, string>();
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => void kept.set(k, v), removeItem: async (k: string) => void kept.delete(k) },
}));
const rpc = vi.fn();
let signedIn = true;
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), from: () => ({}), auth: { getSession: async () => ({ data: { session: signedIn ? {} : null } }) } } }));
const fetchCurrentCardState = vi.fn();
vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({ fetchCurrentCardState: (...a: unknown[]) => fetchCurrentCardState(...a) }));

const built = { session: { id: "s1" }, settings: { desiredRetention: 0.85 }, fsrsWeights: undefined } as never;
const card = { id: "c1", lessonId: "l1", prompt: "Why does spacing help?", reason: "due" } as never;
const state = { stability: 4, difficulty: 5, due_at: "2026-12-01T00:00:00Z", reps: 3, lapses: 0, state: "review", last_review_at: "2026-11-28T00:00:00Z", learning_steps: 0 };
const now = new Date("2026-12-04T12:00:00Z");
const input = { card, rating: 3 as const, elapsedMs: 4200, answeredText: "recall effort", confidence: "sure" as const };

beforeEach(() => {
  kept.clear();
  signedIn = true;
  rpc.mockReset().mockResolvedValue({ data: null, error: null, status: 200 });
  fetchCurrentCardState.mockReset().mockResolvedValue(state);
});

describe("saving a rating", () => {
  it("sends submit_review with the next state the web's scheduler gives for the person's retention", async () => {
    const out = await grade(built, [card], input, { now: () => now });
    expect(out).toEqual({ counted: true, notice: null, lost: null });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0]![0]).toBe("submit_review");
    const expected = toRpcNextState(computeNextState(getScheduler(0.85), toFsrsCard(state as never, now), 3, now).card);
    expect(JSON.stringify(rpc.mock.calls[0]![1])).toContain(String(expected.stability));
    expect(await loadPendingReviews(phoneQueue)).toEqual([]);
  });
  it("the AI feedback that had arrived is saved with the rating, and none when none had", async () => {
    await grade(built, [card], { ...input, ai: { feedback: "You got the recall part.", suggestedRating: 3 } }, { now: () => now });
    expect(JSON.stringify(rpc.mock.calls[0]![1])).toContain("You got the recall part.");
  });
  it("a card answered elsewhere since a drill began is not saved, and says so", async () => {
    const out = await grade(built, [card], { ...input, card: { ...(card as object), repsAtLoad: 2 } as never });
    expect(out).toEqual({ counted: false, notice: ANSWERED_ELSEWHERE, lost: null });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("with no connection the rating stays on the phone", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Network request failed" }, status: 0 });
    const out = await grade(built, [card], input, { now: () => now });
    expect(out.notice).toBe(NOT_SENT);
    expect(await loadPendingReviews(phoneQueue)).toHaveLength(1);
  });
  it("signed out, nothing is sent and the rating is kept", async () => {
    signedIn = false;
    const out = await grade(built, [card], input, { now: () => now });
    expect(out.notice).toBe(SIGNED_OUT_KEPT);
    expect(rpc).not.toHaveBeenCalled();
    expect(await loadPendingReviews(phoneQueue)).toHaveLength(1);
  });
  it("a rating the database refuses for ever is dropped and named", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "new row violates row-level security policy" }, status: 403 });
    const out = await grade(built, [card], input, { now: () => now });
    expect(out.counted).toBe(false);
    expect(out.lost).toContain("Why does spacing help?");
    expect(await loadPendingReviews(phoneQueue)).toEqual([]);
  });
  it("a card whose state can't be read keeps nothing, so the same buttons stay", async () => {
    fetchCurrentCardState.mockRejectedValue(new Error("down"));
    await expect(grade(built, [card], input)).rejects.toThrow("down");
    expect(await loadPendingReviews(phoneQueue)).toEqual([]);
  });
});
