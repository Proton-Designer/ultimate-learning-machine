// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const saveTestAnswer = vi.fn();
const revalidatePath = vi.fn();
const rpc = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/self-mastery/book-test/answer", () => ({ saveTestAnswer: (...a: unknown[]) => saveTestAnswer(...a) }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import { answerBookTest, startBookTest } from "../[bookId]/test-actions";

const ID = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const CARD = "bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb";
const supabase = { rpc: (...a: unknown[]) => rpc(...a) };

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase, userId: "user-1" });
  rpc.mockResolvedValue({ data: "t", error: null });
  saveTestAnswer.mockResolvedValue({ status: "recorded", finished: false });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("starting a final test", () => {
  it("asks the database for this book and refreshes the pages", async () => {
    expect(await startBookTest(ID)).toEqual({ status: "started" });
    expect(rpc).toHaveBeenCalledWith("start_book_test", { p_book_id: ID });
    expect(revalidatePath).toHaveBeenCalledWith("/library/[bookId]", "page");
  });
  it.each([
    ["start_book_test: wait", "wait"],
    ["start_book_test: not ready", "not_ready"],
    ["start_book_test: already mastered", "mastered"],
    ["start_book_test: book not available", "gone"],
    ["something about columns", "failed"],
  ])("%s => %s, without database words", async (message, status) => {
    rpc.mockResolvedValue({ data: null, error: { message, code: "P0001" } });
    expect(await startBookTest(ID)).toEqual({ status });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
  it("something that is not a book id goes nowhere; a signed-out visitor is refused first", async () => {
    expect(await startBookTest("1 or 1=1")).toEqual({ status: "gone" });
    expect(rpc).not.toHaveBeenCalled();
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(startBookTest("x")).rejects.toThrow("Not authenticated");
  });
});

describe("answering", () => {
  it("saves the person's own rating; the other pages are refreshed only after the last answer", async () => {
    expect(await answerBookTest(ID, CARD, 3, "  mine  ", 1500.7)).toEqual({ status: "saved", finished: false });
    expect(saveTestAnswer).toHaveBeenCalledWith(supabase, "user-1", { testId: ID, cardId: CARD, rating: 3, answeredText: "mine", elapsedMs: 1501, confidence: null });
    expect(revalidatePath).not.toHaveBeenCalled();
    saveTestAnswer.mockResolvedValue({ status: "already", finished: true });
    expect(await answerBookTest(ID, CARD, 3, "", 1)).toEqual({ status: "saved", finished: true });
    expect(revalidatePath).toHaveBeenCalledWith("/library/[bookId]/test", "page");
  });
  it("how sure is passed on as one of the three words or nothing (a screen from before the question sends none)", async () => {
    for (const sure of ["sure", "think_so", "guessing", null] as const) await answerBookTest(ID, CARD, 3, "", 1, sure);
    await answerBookTest(ID, CARD, 3, "", 1);
    expect(saveTestAnswer.mock.calls.map((c) => (c[2] as { confidence: unknown }).confidence)).toEqual(["sure", "think_so", "guessing", null, null]);
    saveTestAnswer.mockClear();
    for (const sure of ["certain", "", "SURE", 1]) expect(await answerBookTest(ID, CARD, 3, "", 1, sure as never)).toEqual({ status: "gone" });
    expect(saveTestAnswer).not.toHaveBeenCalled();
  });
  it("what the browser sends is bounded and checked", async () => {
    await answerBookTest(ID, CARD, 1, "x".repeat(9000), -5);
    await answerBookTest(ID, CARD, 1, null as never, Number.NaN);
    await answerBookTest(ID, CARD, 1, "", 1e12);
    expect(saveTestAnswer.mock.calls.map((c) => [(c[2] as { answeredText: string }).answeredText.length, (c[2] as { elapsedMs: number }).elapsedMs])).toEqual([[2000, 0], [0, 0], [0, 3_600_000]]);
    saveTestAnswer.mockClear();
    for (const args of [["x", CARD, 3], [ID, "x", 3], [ID, CARD, 0], [ID, CARD, 5], [ID, CARD, 2.5]] as const) expect(await answerBookTest(args[0], args[1], args[2], "", 1)).toEqual({ status: "gone" });
    expect(saveTestAnswer).not.toHaveBeenCalled();
  });
  it("a test or book that went away is said as such; anything else as a failure, never as saved", async () => {
    for (const message of ["answer_book_test: test not found", "answer_book_test: book not available", "answer_book_test: not a question of this test", "submit_review: book for card x has been deleted"]) {
      saveTestAnswer.mockRejectedValue(new Error(message));
      expect(await answerBookTest(ID, CARD, 3, "", 1)).toEqual({ status: "gone" });
    }
    saveTestAnswer.mockRejectedValue(new Error("connection reset"));
    expect(await answerBookTest(ID, CARD, 3, "", 1)).toEqual({ status: "failed" });
  });
});
