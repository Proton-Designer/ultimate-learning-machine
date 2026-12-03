// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const savePersonSplit = vi.fn();
const planMatching = vi.fn();
const runMatching = vi.fn();
const revalidatePath = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/self-mastery/concepts/matches", () => ({ savePersonSplit: (...a: unknown[]) => savePersonSplit(...a) }));
vi.mock("@/lib/self-mastery/concepts/run-matching", () => ({ planMatching: (...a: unknown[]) => planMatching(...a), runMatching: (...a: unknown[]) => runMatching(...a) }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import { findMatchingIdeas, planConceptMatching, splitConcept } from "../concepts/actions";

const A = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const B = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";
const C = "cccccccc-3333-4333-8333-cccccccccccc";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "client", userId: "user-1" });
  planMatching.mockResolvedValue("plan");
  runMatching.mockResolvedValue("result");
  savePersonSplit.mockResolvedValue(undefined);
});

describe("the concept map's actions", () => {
  it("signed out: nothing is read or run", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(planConceptMatching()).rejects.toThrow("Not authenticated");
    await expect(findMatchingIdeas()).rejects.toThrow("Not authenticated");
    await expect(splitConcept([A, B])).rejects.toThrow("Not authenticated");
    for (const m of [planMatching, runMatching, savePersonSplit]) expect(m).not.toHaveBeenCalled();
  });
  it("act with the session's own client and id; a run refreshes the page", async () => {
    expect(await planConceptMatching()).toBe("plan");
    expect(planMatching).toHaveBeenCalledWith("client", "user-1");
    expect(runMatching).not.toHaveBeenCalled(); // looking at what it would use never runs it
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(await findMatchingIdeas()).toBe("result");
    expect(runMatching).toHaveBeenCalledWith("client", "user-1");
    expect(revalidatePath).toHaveBeenCalledWith("/library/concepts");
  });
  it("a split keeps every pair among the lessons apart", async () => {
    expect(await splitConcept([A, B, C, A])).toEqual({ ok: true });
    expect(savePersonSplit).toHaveBeenCalledWith("client", "user-1", [[A, B], [A, C], [B, C]]);
  });
  it.each([[[]], [[A]], [[A, A]], [[A, "x"]], [Array.from({ length: 61 }, () => A)], ["not a list"]])("refuses %j without saving", async (input) => {
    expect(await splitConcept(input as never)).toEqual({ ok: false });
    expect(savePersonSplit).not.toHaveBeenCalled();
  });
  it("a refused save is not claimed as done", async () => {
    savePersonSplit.mockRejectedValue(new Error("db"));
    expect(await splitConcept([A, B])).toEqual({ ok: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
