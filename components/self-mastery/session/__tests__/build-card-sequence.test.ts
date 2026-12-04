import { describe, expect, it } from "vitest";
import { buildCardSequence, rollNextInterstitialGap, SIBLING_GAP } from "../build-card-sequence";
import type { SessionCard, SessionPlan } from "@/lib/self-mastery/session/types";

function card(id: string, reason: SessionCard["reason"], queuePosition = 0): SessionCard {
  return { id, lessonId: `l-${id}`, bookId: "b1", promptType: "free_recall", prompt: id, reason, queuePosition };
}

describe("buildCardSequence", () => {
  it("orders warm-up, due, then new, with the closer always last even though it was pulled from `fresh`", () => {
    const plan: SessionPlan = {
      warmUp: [card("w", "warm_up")],
      due: [card("d1", "due"), card("d2", "due")],
      fresh: [card("n1", "new")],
      closer: card("closer", "new"),
    };
    expect(buildCardSequence(plan).map((c) => c.id)).toEqual(["w", "d1", "d2", "n1", "closer"]);
  });

  it("omits the closer entirely when there isn't one, never fabricating one", () => {
    const plan: SessionPlan = { warmUp: [], due: [card("d1", "due")], fresh: [], closer: null };
    expect(buildCardSequence(plan).map((c) => c.id)).toEqual(["d1"]);
  });

  it("returns an empty sequence for a fully empty plan (the 'nothing due today' success state)", () => {
    const plan: SessionPlan = { warmUp: [], due: [], fresh: [], closer: null };
    expect(buildCardSequence(plan)).toEqual([]);
  });
});

// Requirement: INTERLEAVE, don't append. get_session_queue
// already round-robins book/course sources by queue_position; a naive "cards then
// questions" append would throw that interleaving away.
describe("rollNextInterstitialGap", () => {
  it("only ever returns 4, 5, or 6", () => {
    for (const r of [0, 0.33, 0.66, 0.99]) {
      expect(rollNextInterstitialGap(() => r)).toBeGreaterThanOrEqual(4);
      expect(rollNextInterstitialGap(() => r)).toBeLessThanOrEqual(6);
    }
  });

  it("is deterministic for a given random source", () => {
    expect(rollNextInterstitialGap(() => 0)).toBe(4);
    expect(rollNextInterstitialGap(() => 0.999)).toBe(6);
  });
});

describe("two cards of one idea are kept apart", () => {
  const of = (id: string, idea: string, reason: SessionCard["reason"] = "due"): SessionCard => ({ ...card(id, reason), lessonId: idea });
  const session = (due: SessionCard[], closer: SessionCard | null = null, warmUp: SessionCard[] = []): SessionPlan => ({ warmUp, due, fresh: [], closer });
  const closest = (cards: SessionCard[]) => Math.min(...cards.flatMap((c, i) => cards.slice(i + 1).flatMap((d, j) => (d.lessonId === c.lessonId ? [j] : []))));
  const ids = (cards: SessionCard[]) => cards.map((c) => c.id).join(" ");

  it("the case found live: a fill-in two cards after the full answer moves to three or more apart", () => {
    const out = buildCardSequence(session([of("full", "A"), of("b", "B"), of("fill", "A"), of("c", "C"), of("d", "D"), of("e", "E")]));
    expect(ids(out)).toBe("full b c d fill e");
    expect(closest(out)).toBeGreaterThanOrEqual(SIBLING_GAP);
  });
  it("many cards of one idea among enough others are all spread, the warm-up first", () => {
    const due = [of("a2", "A"), of("a3", "A"), ...["B", "C", "D", "E", "F", "G"].map((l) => of(l, l))];
    const out = buildCardSequence(session(due, null, [of("a1", "A", "warm_up")]));
    expect(out[0]!.id).toBe("a1");
    expect(out).toHaveLength(9);
    expect(closest(out)).toBeGreaterThanOrEqual(SIBLING_GAP);
  });
  it("the closer stays last and its idea's other card is not just before it", () => {
    const out = buildCardSequence(session([of("b", "B"), of("c", "C"), of("a", "A"), of("d", "D"), of("e", "E"), of("f", "F")], of("last", "A")));
    expect(out.at(-1)!.id).toBe("last");
    expect(closest(out)).toBeGreaterThanOrEqual(SIBLING_GAP);
  });
  it("too few ideas to keep them apart: every card is still shown, each idea as far from itself as can be", () => {
    const out = buildCardSequence(session([of("a1", "A"), of("a2", "A"), of("a3", "A"), of("b1", "B"), of("b2", "B"), of("b3", "B")]));
    expect(out).toHaveLength(6);
    expect(out.map((c) => c.lessonId).join("")).toBe("ABABAB");
  });
  it("one idea only: all of its cards, in order", () => {
    expect(ids(buildCardSequence(session([of("a1", "A"), of("a2", "A")], of("a3", "A"))))).toBe("a1 a2 a3");
  });
  it("nothing moves in a session whose cards are apart already", () => {
    const due = ["A", "B", "C", "D", "A", "B"].map((l, i) => of(`${l}${i}`, l));
    expect(ids(buildCardSequence(session(due)))).toBe(due.map((c) => c.id).join(" "));
  });
});
