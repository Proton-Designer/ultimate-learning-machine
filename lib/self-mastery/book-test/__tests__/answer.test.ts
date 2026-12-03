// @vitest-environment node
import { generatorParameters } from "ts-fsrs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchCardState = vi.fn();
const loadSessionSettings = vi.fn();
const getUserFsrsWeights = vi.fn();
const getScheduler = vi.fn();
vi.mock("@/lib/self-mastery/session/build-session", () => ({ fetchCardState: (...a: unknown[]) => fetchCardState(...a), loadSessionSettings: (...a: unknown[]) => loadSessionSettings(...a) }));
vi.mock("@/lib/self-mastery/fsrs-tuning", () => ({ getUserFsrsWeights: (...a: unknown[]) => getUserFsrsWeights(...a) }));
vi.mock("@/lib/self-mastery/fsrs-scheduler", async (original) => {
  const real = await original<typeof import("@/lib/self-mastery/fsrs-scheduler")>();
  return { ...real, getScheduler: (...a: Parameters<typeof real.getScheduler>) => (getScheduler(...a), real.getScheduler(...a)) };
});

import { saveTestAnswer } from "../answer";

const state = (reps: number) => ({ stability: 5, difficulty: 5, dueAt: "2026-12-05T00:00:00Z", reps, lapses: 0, state: "review", lastReviewAt: "2026-12-01T00:00:00Z", learningSteps: 0 });
const input = { testId: "t", cardId: "c", rating: 3 as const, elapsedMs: 10, answeredText: "mine" };
const now = () => new Date("2026-12-03T10:00:00Z");
const rpc = vi.fn();
const upsert = vi.fn();
const client = { rpc: (...a: unknown[]) => rpc(...a), from: (table: string) => ({ upsert: (...a: unknown[]) => upsert(table, ...a) }) } as never;

beforeEach(() => {
  vi.clearAllMocks();
  loadSessionSettings.mockResolvedValue({ desiredRetention: 0.85 });
  getUserFsrsWeights.mockResolvedValue(undefined);
  fetchCardState.mockResolvedValue(state(2));
  rpc.mockResolvedValue({ data: { status: "recorded", finished: false }, error: null });
  upsert.mockResolvedValue({ error: null });
});

describe("saving one answer of a test", () => {
  it("computes the next date on the server with the person's own retention, and hands it to answer_book_test", async () => {
    expect(await saveTestAnswer(client, "user-1", input, now)).toEqual({ status: "recorded", finished: false });
    expect(getScheduler).toHaveBeenCalledWith(0.85, undefined);
    expect(fetchCardState).toHaveBeenCalledWith(client, "user-1", "c");
    const [name, args] = rpc.mock.calls[0]! as [string, Record<string, unknown>];
    expect(name).toBe("answer_book_test");
    expect(args).toMatchObject({ p_test_id: "t", p_card_id: "c", p_rating: 3, p_elapsed_ms: 10, p_answered_text: "mine", p_next_state: { reps: 3, state: "review" } });
    expect(Date.parse((args.p_next_state as { due_at: string }).due_at)).toBeGreaterThan(now().getTime());
  });
  it("hands over how sure the person said they were; nothing said sends the six values a database from before file 001600 knows", async () => {
    await saveTestAnswer(client, "u", { ...input, confidence: "guessing" }, now);
    await saveTestAnswer(client, "u", { ...input, confidence: null }, now);
    await saveTestAnswer(client, "u", input, now);
    const sent = rpc.mock.calls.map((c) => c[1] as Record<string, unknown>);
    expect(sent[0]).toMatchObject({ p_confidence: "guessing" });
    expect(sent.slice(1).map((a) => Object.keys(a).sort())).toEqual(Array(2).fill(["p_answered_text", "p_card_id", "p_elapsed_ms", "p_next_state", "p_rating", "p_test_id"]));
  });
  it("a database without the file: saved without how sure, so the test goes on", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    expect(await saveTestAnswer(client, "u", { ...input, confidence: "sure" }, now)).toEqual({ status: "recorded", finished: false });
    expect(rpc.mock.calls.map((c) => "p_confidence" in (c[1] as object))).toEqual([true, false]);
  });
  it("only a missing function drops it: other failures keep it or are thrown", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: new Error("submit_review: reps must increase by exactly 1 (was 3, proposed 3)") });
    await saveTestAnswer(client, "u", { ...input, confidence: "sure" }, now);
    expect(rpc.mock.calls.map((c) => (c[1] as { p_confidence?: string }).p_confidence)).toEqual(["sure", "sure"]);
    rpc.mockClear();
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "answer_book_test: not for connector sessions" } });
    await expect(saveTestAnswer(client, "u", { ...input, confidence: "sure" }, now)).rejects.toMatchObject({ code: "42501" });
    expect(rpc).toHaveBeenCalledTimes(1);
    rpc.mockClear();
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    await expect(saveTestAnswer(client, "u", input, now)).rejects.toMatchObject({ code: "PGRST202" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("uses the person's own fitted weights, read for this person", async () => {
    const weights = generatorParameters().w.map((w, i) => (i === 0 ? w + 0.5 : w));
    getUserFsrsWeights.mockResolvedValue(weights);
    await saveTestAnswer(client, "user-1", input, now);
    expect(getUserFsrsWeights).toHaveBeenCalledWith(client, "user-1");
    expect(getScheduler).toHaveBeenCalledWith(0.85, weights);
  });
  it("makes the person's settings row before reading it, and never overwrites one that is there", async () => {
    const order: string[] = [];
    upsert.mockImplementation(async () => (order.push("made"), { error: null }));
    loadSessionSettings.mockImplementation(async () => (order.push("read"), { desiredRetention: 0.85 }));
    await saveTestAnswer(client, "user-1", input, now);
    expect(upsert).toHaveBeenCalledWith("user_settings", { user_id: "user-1" }, { onConflict: "user_id", ignoreDuplicates: true });
    expect(order).toEqual(["made", "read"]);
  });
  it("if that row cannot be made, nothing is saved", async () => {
    upsert.mockResolvedValue({ error: new Error("no") });
    await expect(saveTestAnswer(client, "u", input, now)).rejects.toThrow("no");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("stale numbers: read again and tried once more", async () => {
    fetchCardState.mockResolvedValueOnce(state(2)).mockResolvedValueOnce(state(3));
    rpc.mockResolvedValueOnce({ data: null, error: new Error("submit_review: reps must increase by exactly 1 (was 3, proposed 3)") });
    await saveTestAnswer(client, "u", input, now);
    expect(rpc.mock.calls.map((c) => (c[1] as { p_next_state: { reps: number } }).p_next_state.reps)).toEqual([3, 4]);
  });
  it("only once more, and no second try for any other failure", async () => {
    rpc.mockResolvedValue({ data: null, error: new Error("submit_review: reps must increase by exactly 1 (was 3, proposed 3)") });
    await expect(saveTestAnswer(client, "u", input, now)).rejects.toThrow("reps must increase");
    expect(rpc).toHaveBeenCalledTimes(2);
    rpc.mockClear();
    rpc.mockResolvedValue({ data: null, error: new Error("answer_book_test: test not found") });
    await expect(saveTestAnswer(client, "u", input, now)).rejects.toThrow("test not found");
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("a reply that is not what the database says is not read as saved", async () => {
    rpc.mockResolvedValue({ data: { ok: true }, error: null });
    await expect(saveTestAnswer(client, "u", input, now)).rejects.toThrow();
  });
});
