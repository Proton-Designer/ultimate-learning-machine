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
const revalidated = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath: revalidated }));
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
  revalidated.mockClear();
});

describe("promoteLesson", () => {
  it("SESSION FIRST: a signed-out caller is refused before the values are even looked at", async () => {
    signedIn = false;
    await expect(promoteLesson({ lessonId: LESSON, cue: "c", action: "x" })).rejects.toThrow("Not authenticated");
    expect(order).toEqual(["requireUser"]);
    expect(promoteCore).not.toHaveBeenCalled();
    // even with values that would be refused, the person is asked for first (a signed-out caller learns nothing about the values)
    await expect(promoteLesson({ lessonId: 5, acceptedText: 5 })).rejects.toThrow("Not authenticated");
    await expect(promoteLesson(undefined)).rejects.toThrow("Not authenticated");
  });

  const BAD = { ok: false, message: "That didn't look right. Reload and try again." };
  const BOTH = { ok: false, message: "Write both parts: when it happens, and what you'll do." };

  it("hands the core the caller's own id and time zone, the checked lesson id and the two parts as ONE sentence; the pages that show it are drawn again", async () => {
    expect(await promoteLesson({ lessonId: LESSON, cue: "  If lunch ends ", action: " I'll walk  " })).toEqual({ ok: true, promotionId: "p1" });
    expect(promoteCore).toHaveBeenCalledWith({ marker: "client" }, USER, "America/Chicago", { lessonId: LESSON, acceptedText: "If lunch ends, I'll walk." });
    expect(revalidated.mock.calls).toEqual([["/library"], ["/library/[bookId]", "page"], ["/review"]]);
  });

  const TOO_LONG = { ok: false, message: "That's too long: \u201cIf this happens\u201d holds 300 characters and \u201cI\u2019ll\u201d holds 700. Nothing was saved." };
  const saved = () => (promoteCore.mock.calls.at(-1)![3] as { acceptedText: string }).acceptedText;
  const A298 = "a".repeat(298);

  it.each<[string, string, string, string]>([
    ["words the form already says before a long 'when'", `When ${"c".repeat(300)}`, "walk", `If ${"c".repeat(300)}, I'll walk.`],
    ["'then I will' before a long action", "lunch ends", `then I will ${"w".repeat(700)}`, `If lunch ends, I'll ${"w".repeat(700)}.`],
    ["double spaces and pasted line breaks", `  ${A298}   \n\n b  `, "walk", `If ${A298} b, I'll walk.`],
    ["end marks after a part that is just long enough", `${"c".repeat(300)}......`, `${"w".repeat(699)}.,;  `, `If ${"c".repeat(300)}, I'll ${"w".repeat(699)}.`],
    ["a character of two halves at the very end", `${"c".repeat(298)}😀`, "walk", `If ${"c".repeat(298)}😀, I'll walk.`],
  ])("a part that fits as shown is saved whole: %s", async (_name, cue, action, sentence) => {
    expect(await promoteLesson({ lessonId: LESSON, cue, action })).toEqual({ ok: true, promotionId: "p1" });
    expect(saved()).toBe(sentence);
  });

  it.each<[string, string, string]>([
    ["'when' one too many", `When ${"c".repeat(301)}`, "walk"],
    ["action one too many", "lunch ends", `I'll ${"w".repeat(701)}`],
    ["a character of two halves across the limit", `${"c".repeat(299)}😀`, "walk"],
    ["a 10 MB 'when'", "c".repeat(10_000_000), "walk"],
    ["a 10 MB action of spaces and dots", "lunch ends", `walk ${". ".repeat(5_000_000)}x`],
    ["more raw text than is ever looked into, though little would be left of it", `lunch${" ".repeat(5_000)}`, "walk"],
  ])("a part that is too long is refused with words, never shortened: %s", async (_name, cue, action) => {
    const started = Date.now();
    expect(await promoteLesson({ lessonId: LESSON, cue, action })).toEqual(TOO_LONG);
    expect(promoteCore).not.toHaveBeenCalled();
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("what cannot be stored is made storable before it is measured and saved", async () => {
    await promoteLesson({ lessonId: LESSON, cue: "a\u0000b \ud83d", action: "walk" });
    expect(saved()).toBe("If ab \ufffd, I'll walk.");
  });

  it("values that are not what they should be never crash the action: a bad id is refused; a missing part is asked for; nothing reaches the core", async () => {
    for (const bad of [undefined, null, 5, "x".repeat(65), "", {}, [LESSON]]) expect(await promoteLesson({ lessonId: bad, cue: "x", action: "y" })).toEqual(BAD);
    for (const input of [undefined, null, "text", 5, []]) expect(await promoteLesson(input)).toEqual(BAD);
    for (const text of [5, {}, null, ["a"], true, "", "   "]) {
      expect(await promoteLesson({ lessonId: LESSON, cue: text, action: "walk" })).toEqual(BOTH);
      expect(await promoteLesson({ lessonId: LESSON, cue: "lunch ends", action: text })).toEqual(BOTH);
    }
    // a screen from before there were two parts
    expect(await promoteLesson({ lessonId: LESSON, acceptedText: "walk after lunch" })).toEqual(BOTH);
    expect(promoteCore).not.toHaveBeenCalled();
    expect(revalidated).not.toHaveBeenCalled();
  });

  it("ONLY PLANNED SENTENCES ARE SHOWN: an error that is not one of ours (a database error, a bug) becomes the generic sentence, whatever it says", async () => {
    for (const bad of [new Error("SECRET database detail: relation lesson_promotions"), new TypeError("x is undefined"), "boom", { message: "SECRET" }, null]) {
      promoteCore.mockRejectedValueOnce(bad);
      expect(await promoteLesson({ lessonId: LESSON, cue: "c", action: "x" })).toEqual({ ok: false, message: "Something went wrong. Nothing was saved. Please try again." });
    }
  });

  it("the profile read is inside the same safety net: when it fails the person gets the generic sentence, not a thrown error, and nothing is written", async () => {
    getProfileFails.value = true;
    expect(await promoteLesson({ lessonId: LESSON, cue: "c", action: "x" })).toEqual({ ok: false, message: "Something went wrong. Nothing was saved. Please try again." });
    expect(promoteCore).not.toHaveBeenCalled();
  });

  it("a core refusal comes back as a message, not an error; a thing that is not an Error gets the plain generic sentence", async () => {
    promoteCore.mockRejectedValueOnce(new PromotionMessage("That book is hidden, so its lessons can't be tried. Restore the book first."));
    expect(await promoteLesson({ lessonId: LESSON, cue: "c", action: "x" })).toEqual({ ok: false, message: "That book is hidden, so its lessons can't be tried. Restore the book first." });
    promoteCore.mockRejectedValueOnce("boom");
    expect(await promoteLesson({ lessonId: LESSON, cue: "c", action: "x" })).toEqual({ ok: false, message: "Something went wrong. Nothing was saved. Please try again." });
  });
});

describe("recordVerdict", () => {
  it("SESSION FIRST: a signed-out caller is refused before anything else", async () => {
    signedIn = false;
    await expect(recordVerdict({ promotionId: PROMOTION, verdict: "adopted", reason: "", answered: 0 })).rejects.toThrow("Not authenticated");
    expect(order).toEqual(["requireUser"]);
    expect(verdictCore).not.toHaveBeenCalled();
    await expect(recordVerdict({ promotionId: 5, verdict: "nonsense" })).rejects.toThrow("Not authenticated");
    await expect(recordVerdict(null)).rejects.toThrow("Not authenticated");
  });

  it("hands the core the caller's own id, the checked promotion id, the verdict and the trimmed reason (cut to 1000)", async () => {
    expect(await recordVerdict({ promotionId: PROMOTION, verdict: "abandoned", reason: `  ${"r".repeat(5000)}  `, answered: 0 })).toEqual({ ok: true });
    const call = verdictCore.mock.calls[0]!;
    expect(call[1]).toBe(USER);
    expect(call[2]).toEqual({ promotionId: PROMOTION, verdict: "abandoned", reason: "r".repeat(1000), answered: 0 });
    expect(revalidated.mock.calls).toEqual([["/library"], ["/library/[bookId]", "page"], ["/review"]]);
  });

  it("only the three real answers are accepted; anything else is refused without calling the core", async () => {
    for (const verdict of ["", "ADOPTED", "adopt", "retired", null, undefined, 1, {}, ["adopted"]]) {
      expect(await recordVerdict({ promotionId: PROMOTION, verdict, reason: "", answered: 0 })).toEqual({ ok: false, message: "That didn't look right. Reload and try again." });
    }
    for (const verdict of ["adopted", "abandoned", "still_testing"]) {
      expect((await recordVerdict({ promotionId: PROMOTION, verdict, reason: "because", answered: 0 })).ok).toBe(true);
    }
    expect(verdictCore).toHaveBeenCalledTimes(3);
  });

  it("a bad promotion id, a non-text reason, or a non-object never crash the action", async () => {
    for (const bad of [undefined, null, 5, "y".repeat(65), "", {}]) {
      expect((await recordVerdict({ promotionId: bad, verdict: "adopted", reason: "", answered: 0 })).ok).toBe(false);
    }
    for (const input of [undefined, null, "text", 5, []]) expect((await recordVerdict(input)).ok).toBe(false);
    expect(verdictCore).not.toHaveBeenCalled();
    await recordVerdict({ promotionId: PROMOTION, verdict: "abandoned", reason: { a: 1 }, answered: 0 });
    expect((verdictCore.mock.calls[0]![2] as { reason: string }).reason).toBe("");
  });

  it("how many answers the screen had seen is a small whole number, or nothing is done", async () => {
    for (const answered of [undefined, null, -1, 1.5, "0", 10_001, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(await recordVerdict({ promotionId: PROMOTION, verdict: "adopted", reason: "", answered })).toEqual({ ok: false, message: "That didn't look right. Reload and try again." });
    }
    expect(verdictCore).not.toHaveBeenCalled();
    await recordVerdict({ promotionId: PROMOTION, verdict: "adopted", reason: "", answered: 7 });
    expect((verdictCore.mock.calls[0]![2] as { answered: number }).answered).toBe(7);
  });

  it("the plain 'already answered' sentence comes back as a message", async () => {
    verdictCore.mockRejectedValueOnce(new PromotionMessage("You already gave this one its final answer. An answer is saved once and can't be changed."));
    expect(await recordVerdict({ promotionId: PROMOTION, verdict: "adopted", reason: "", answered: 0 })).toEqual({ ok: false, message: "You already gave this one its final answer. An answer is saved once and can't be changed." });
  });

  it("only planned sentences are shown for a verdict too: any other error becomes the generic sentence", async () => {
    for (const bad of [new Error("SECRET database detail"), "boom", null]) {
      verdictCore.mockRejectedValueOnce(bad);
      expect(await recordVerdict({ promotionId: PROMOTION, verdict: "adopted", reason: "", answered: 0 })).toEqual({ ok: false, message: "Something went wrong. Nothing was saved. Please try again." });
    }
  });
});
