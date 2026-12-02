import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { method: string; args: unknown[] }[] = [];
let result: { data: unknown; error: unknown } = { data: [], error: null };
const chain: Record<string, unknown> = {};
for (const m of ["select", "eq", "not", "order", "limit"]) {
  chain[m] = (...args: unknown[]) => {
    calls.push({ method: m, args });
    return chain;
  };
}
chain.then = (resolve: (v: unknown) => void) => resolve(result);
vi.mock("@/lib/supabase/auth", () => ({ requireUser: async () => ({ supabase: { from: (t: string) => { calls.push({ method: "from", args: [t] }); return chain; } }, userId: "user-1" }) }));

const { pairsFromReviews, getCalibration } = await import("../get-calibration");

beforeEach(() => {
  calls.length = 0;
  result = { data: [], error: null };
});

describe("pairsFromReviews", () => {
  it("counts Good and Easy as remembered, Again and Hard as not", () => {
    const pairs = pairsFromReviews([1, 2, 3, 4].map((rating) => ({ confidence: "sure", rating })));
    expect(pairs.map((p) => p.correct)).toEqual([false, false, true, true]);
  });

  it("skips reviews with no confidence tap or an unknown value", () => {
    const pairs = pairsFromReviews([
      { confidence: null, rating: 3 },
      { confidence: "whatever", rating: 3 },
      { confidence: "guessing", rating: 4 },
    ]);
    expect(pairs).toEqual([{ confidence: "guessing", correct: true }]);
  });
});

describe("getCalibration", () => {
  it("reads only the caller's own recent confidence-tagged reviews, newest first, bounded", async () => {
    await getCalibration();
    expect(calls).toContainEqual({ method: "from", args: ["reviews"] });
    expect(calls).toContainEqual({ method: "eq", args: ["user_id", "user-1"] });
    expect(calls).toContainEqual({ method: "not", args: ["confidence", "is", null] });
    expect(calls).toContainEqual({ method: "order", args: ["reviewed_at", { ascending: false }] });
    expect(calls).toContainEqual({ method: "limit", args: [500] });
  });

  it("says there is not enough data when there are few reviews", async () => {
    result = { data: [{ confidence: "sure", rating: 3 }], error: null };
    expect(await getCalibration()).toMatchObject({ status: "insufficient_data", sampleSize: 1 });
  });

  it("flags overconfidence from real ratings: 'Sure' but not remembered half the time", async () => {
    result = {
      data: [
        ...Array.from({ length: 10 }, () => ({ confidence: "sure", rating: 3 })),
        ...Array.from({ length: 10 }, () => ({ confidence: "sure", rating: 1 })),
        ...Array.from({ length: 5 }, () => ({ confidence: "guessing", rating: 3 })),
      ],
      error: null,
    };
    expect(await getCalibration()).toMatchObject({ status: "overconfident", sureActualCorrectRate: 0.5 });
  });

  it("a read error throws (the page turns it into 'no card')", async () => {
    result = { data: null, error: new Error("db down") };
    await expect(getCalibration()).rejects.toThrow("db down");
  });
});
