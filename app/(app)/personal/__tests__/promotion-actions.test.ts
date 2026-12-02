import { beforeEach, describe, expect, it, vi } from "vitest";

// The order matters: the session is checked FIRST; then every value from the browser is made safe; then the core runs with the
// caller's own id and time zone. Everything the actions hand on is recorded here.
const order: string[] = [];
const getProfileFails = vi.hoisted(() => ({ value: false }));
let signedIn = true;
vi.mock("@/lib/supabase/auth", () => ({
  requireUser: async () => {
    order.push("requireUser");
    if (!signedIn) throw new Error("Not authenticated");
    return { supabase: { marker: "client" }, userId: "11111111-1111-4111-8111-111111111111" };
  },
  getProfile: async () => {
    order.push("getProfile");
    if (getProfileFails.value) throw new Error("SECRET profile table detail");
    return { timezone: "America/Chicago" };
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const promoteCore = vi.fn(async (..._a: unknown[]) => ({ promotionId: "p1" }));
const verdictCore = vi.fn(async (..._a: unknown[]) => ({ verdictId: "v1" }));
vi.mock("@/lib/promotions/actions-core", () => ({
  promoteLessonCore: (...a: unknown[]) => {
    order.push("promoteCore");
    return promoteCore(...a);
  },
  recordVerdictCore: (...a: unknown[]) => {
    order.push("verdictCore");
    return verdictCore(...a);
  },
}));

const { promoteLesson, recordVerdict } = await import("../promotion-actions");
const { PromotionMessage } = await import("@/lib/promotions/messages");


const LESSON = "22222222-2222-4222-8222-222222222222";
const PROMOTION = "33333333-3333-4333-8333-333333333333";
const USER = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  getProfileFails.value = false;
  order.length = 0;
  signedIn = true;
  promoteCore.mockClear();
  verdictCore.mockClear();
});

describe("promoteLesson", () => {
  it("SESSION FIRST: a signed-out caller is refused before the values are even looked at", async () => {
    signedIn = false;
    await expect(promoteLesson({ lessonId: LESSON, acceptedText: "x" })).rejects.toThrow("Not authenticated");
    expect(order).toEqual(["requireUser"]);
    expect(promoteCore).not.toHaveBeenCalled();
    // even with values that would be refused, the person is asked for first (a signed-out caller learns nothing about the values)
    await expect(promoteLesson({ lessonId: 5, acceptedText: 5 })).rejects.toThrow("Not authenticated");
    await expect(promoteLesson(undefined)).rejects.toThrow("Not authenticated");
  });

  it("hands the core the caller's own id and time zone, the checked lesson id and the trimmed text", async () => {
    expect(await promoteLesson({ lessonId: LESSON, acceptedText: "  walk after lunch  " })).toEqual({ ok: true, promotionId: "p1" });
    expect(promoteCore).toHaveBeenCalledWith({ marker: "client" }, USER, "America/Chicago", { lessonId: LESSON, acceptedText: "walk after lunch" });
  });

  it("text is cut to 1000 characters (a 10 MB text never reaches the database)", async () => {
    await promoteLesson({ lessonId: LESSON, acceptedText: "a".repeat(10_000_000) });
    const input = promoteCore.mock.calls[0]![3] as { acceptedText: string };
    expect(input.acceptedText).toHaveLength(1000);
  });

  it("values that are not what they should be never crash the action: a bad id is refused, non-text becomes empty (and the core refuses that)", async () => {
    for (const bad of [undefined, null, 5, "x".repeat(65), "", {}, [LESSON]]) {
      const r = await promoteLesson({ lessonId: bad, acceptedText: "x" });
      expect(r).toEqual({ ok: false, message: "That didn't look right. Reload and try again." });
    }
    for (const input of [undefined, null, "text", 5, [], { lessonId: LESSON }]) {
      const r = await promoteLesson(input);
      expect(r.ok === false || promoteCore.mock.calls.length > 0).toBe(true);
    }
    expect(promoteCore.mock.calls.filter((c) => (c[3] as { lessonId: string }).lessonId !== LESSON)).toEqual([]);
    for (const text of [5, {}, null, ["a"], true]) {
      promoteCore.mockClear();
      await promoteLesson({ lessonId: LESSON, acceptedText: text });
      expect((promoteCore.mock.calls[0]![3] as { acceptedText: string }).acceptedText).toBe("");
    }
  });

  it("ONLY PLANNED SENTENCES ARE SHOWN: an error that is not one of ours (a database error, a bug) becomes the generic sentence, whatever it says", async () => {
    for (const bad of [new Error("SECRET database detail: relation lesson_promotions"), new TypeError("x is undefined"), "boom", { message: "SECRET" }, null]) {
      promoteCore.mockRejectedValueOnce(bad);
      expect(await promoteLesson({ lessonId: LESSON, acceptedText: "x" })).toEqual({ ok: false, message: "Something went wrong. Nothing was saved. Please try again." });
    }
  });

  it("the profile read is inside the same safety net: when it fails the person gets the generic sentence, not a thrown error, and nothing is written", async () => {
    getProfileFails.value = true;
    expect(await promoteLesson({ lessonId: LESSON, acceptedText: "x" })).toEqual({ ok: false, message: "Something went wrong. Nothing was saved. Please try again." });
    expect(promoteCore).not.toHaveBeenCalled();
  });

  it("a core refusal comes back as a message, not an error; a thing that is not an Error gets the plain generic sentence", async () => {
    promoteCore.mockRejectedValueOnce(new PromotionMessage("That book is hidden, so its lessons can't be tried. Restore the book first."));
    expect(await promoteLesson({ lessonId: LESSON, acceptedText: "x" })).toEqual({ ok: false, message: "That book is hidden, so its lessons can't be tried. Restore the book first." });
    promoteCore.mockRejectedValueOnce("boom");
    expect(await promoteLesson({ lessonId: LESSON, acceptedText: "x" })).toEqual({ ok: false, message: "Something went wrong. Nothing was saved. Please try again." });
  });
});

describe("recordVerdict", () => {
  it("SESSION FIRST: a signed-out caller is refused before anything else", async () => {
    signedIn = false;
    await expect(recordVerdict({ promotionId: PROMOTION, verdict: "adopted", reason: "" })).rejects.toThrow("Not authenticated");
    expect(order).toEqual(["requireUser"]);
    expect(verdictCore).not.toHaveBeenCalled();
    await expect(recordVerdict({ promotionId: 5, verdict: "nonsense" })).rejects.toThrow("Not authenticated");
    await expect(recordVerdict(null)).rejects.toThrow("Not authenticated");
  });

  it("hands the core the caller's own id, the checked promotion id, the verdict and the trimmed reason (cut to 1000)", async () => {
    expect(await recordVerdict({ promotionId: PROMOTION, verdict: "abandoned", reason: `  ${"r".repeat(5000)}  ` })).toEqual({ ok: true });
    const call = verdictCore.mock.calls[0]!;
    expect(call[1]).toBe(USER);
    expect(call[2]).toEqual({ promotionId: PROMOTION, verdict: "abandoned", reason: "r".repeat(1000) });
  });

  it("only the three real answers are accepted; anything else is refused without calling the core", async () => {
    for (const verdict of ["", "ADOPTED", "adopt", "retired", null, undefined, 1, {}, ["adopted"]]) {
      expect(await recordVerdict({ promotionId: PROMOTION, verdict, reason: "" })).toEqual({ ok: false, message: "That didn't look right. Reload and try again." });
    }
    for (const verdict of ["adopted", "abandoned", "still_testing"]) {
      expect((await recordVerdict({ promotionId: PROMOTION, verdict, reason: "because" })).ok).toBe(true);
    }
    expect(verdictCore).toHaveBeenCalledTimes(3);
  });

  it("a bad promotion id, a non-text reason, or a non-object never crash the action", async () => {
    for (const bad of [undefined, null, 5, "y".repeat(65), "", {}]) {
      expect((await recordVerdict({ promotionId: bad, verdict: "adopted", reason: "" })).ok).toBe(false);
    }
    for (const input of [undefined, null, "text", 5, []]) expect((await recordVerdict(input)).ok).toBe(false);
    expect(verdictCore).not.toHaveBeenCalled();
    await recordVerdict({ promotionId: PROMOTION, verdict: "abandoned", reason: { a: 1 } });
    expect((verdictCore.mock.calls[0]![2] as { reason: string }).reason).toBe("");
  });

  it("the plain 'already answered' sentence comes back as a message", async () => {
    verdictCore.mockRejectedValueOnce(new PromotionMessage("You already gave this one its final answer. An answer is saved once and can't be changed."));
    expect(await recordVerdict({ promotionId: PROMOTION, verdict: "adopted", reason: "" })).toEqual({ ok: false, message: "You already gave this one its final answer. An answer is saved once and can't be changed." });
  });

  it("only planned sentences are shown for a verdict too: any other error becomes the generic sentence", async () => {
    for (const bad of [new Error("SECRET database detail"), "boom", null]) {
      verdictCore.mockRejectedValueOnce(bad);
      expect(await recordVerdict({ promotionId: PROMOTION, verdict: "adopted", reason: "" })).toEqual({ ok: false, message: "Something went wrong. Nothing was saved. Please try again." });
    }
  });
});
