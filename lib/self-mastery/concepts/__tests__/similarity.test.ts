// @vitest-environment node
import { describe, expect, it } from "vitest";
import { VECTOR_LIMIT, WORD_LIMIT, contentWords, cosine, overlap, prepare, sameIdea, stem, vetoed, type Idea } from "../similarity";
import { HELD_OUT_DIFFERENT, HELD_OUT_SAME, TUNING_DIFFERENT, TUNING_SAME, type Pair } from "./pairs";

const idea = (title: string, claim: string, vector: number[] | null = null, vectorModel: string | null = vector ? "openai:m" : null): Idea => ({ title, claim, vector, vectorModel });
const p = (title: string, claim: string, vector: number[] | null = null, model?: string | null) => prepare(idea(title, claim, vector, model === undefined ? (vector ? "openai:m" : null) : model));
const merged = (pairs: readonly Pair[]) => pairs.filter(([ta, ca, tb, cb]) => sameIdea(p(ta, ca), p(tb, cb)) !== null).map((x) => x[0]);

describe("the word limit, measured on made-up pairs (words only)", () => {
  it("tuning pairs (the limit was chosen on these): 10 of 12 same ideas merged, 0 of 12 different ones", () => {
    expect(WORD_LIMIT).toBe(0.4);
    expect(merged(TUNING_SAME)).toHaveLength(10);
    expect(merged(TUNING_DIFFERENT)).toEqual([]);
  });
  it("held-out pairs (only measured): 1 of 12 same ideas merged (11 missed), 1 of 12 different ones wrongly merged", () => {
    expect(merged(HELD_OUT_SAME)).toEqual(["Keep a small batch"]);
    expect(merged(HELD_OUT_DIFFERENT)).toEqual(["Pay yourself first"]);
    console.log(`concept map word limit ${WORD_LIMIT}: tuning missed ${12 - merged(TUNING_SAME).length}/12, wrong ${merged(TUNING_DIFFERENT).length}/12; held out missed ${12 - merged(HELD_OUT_SAME).length}/12, wrong ${merged(HELD_OUT_DIFFERENT).length}/12`);
  });
});

describe("words", () => {
  it("a rough stem joins the usual forms", () => {
    expect(new Set(["space", "spaced", "spacing", "spaces"].map(stem)).size).toBe(1);
    expect(new Set(["question", "questions"].map(stem)).size).toBe(1);
    expect(new Set(["habit", "habits"].map(stem)).size).toBe(1);
    expect(stem("copies")).toBe("copy");
    expect(stem("pass")).toBe("pass");
  });
  it("small words and the words that negate are not content", () => {
    expect([...contentWords("You should not do the thing")].sort()).toEqual(["should", "thing"]);
  });
  it("overlap is shared over all, and nothing overlaps with nothing", () => {
    expect(overlap(new Set(["a", "b"]), new Set(["b", "c"]))).toBeCloseTo(1 / 3);
    expect(overlap(new Set(), new Set())).toBe(0);
  });
});

describe("vetoes: alike words, opposite or different ideas", () => {
  const base = "Small firms raise the price and keep customers.";
  it.each([
    ["one is negated", "Pricing", "Small firms do not raise the price and keep customers."],
    ["don't counts as not", "Pricing", "Small firms don't raise the price and keep customers."],
    ["never counts", "Pricing", "Small firms never raise the price and keep customers."],
    ["avoid counts", "Pricing", "Small firms avoid a raise in the price and keep customers."],
    ["an opposite word", "Pricing", "Small firms lower the price and keep customers."],
  ])("%s", (_label, title, claim) => {
    expect(vetoed(p("Pricing", base), p(title, claim))).toBe(true);
    expect(sameIdea(p("Pricing", base), p(title, claim))).toBeNull();
  });
  it("different numbers are different ideas; the same number, or a number on one side only, is no veto", () => {
    const a = p("Reviews", "Review the material after 1 day and again later.");
    expect(vetoed(a, p("Reviews", "Review the material after 7 days and again later."))).toBe(true);
    expect(vetoed(a, p("Reviews", "Review the material after 1 day and once more later."))).toBe(false);
    expect(vetoed(a, p("Reviews", "Review the material after a day and again later."))).toBe(false);
  });
  it("both negated is no veto", () => {
    expect(vetoed(p("Bids", "Never bid against yourself."), p("Bids", "Do not bid against yourself."))).toBe(false);
  });
  it("a text with both words of an opposite pair vetoes nothing", () => {
    expect(vetoed(p("Prices", "Prices go up and down with demand."), p("Prices", "Demand moves prices up and down."))).toBe(false);
  });
  it("the identical wording is the same idea even when a rule would veto it", () => {
    expect(sameIdea(p("Anchor", "Never go first."), p("Anchor", "Never go first."))).toBe("words");
  });
  it("two empty ideas are not the same", () => {
    expect(sameIdea(p("", ""), p("", ""))).toBeNull();
  });
});

describe("vectors: extra evidence, never alone", () => {
  // few shared words (above the floor, below the word limit)
  const left = ["Name feelings", "Say the emotion you notice and the person calms."] as const;
  const right = ["Label it", "Putting words on a feeling you notice lowers its force."] as const;
  const near = [1, 0.1];
  it("the pair is below the word limit on its own", () => {
    const shared = overlap(p(...left).content, p(...right).content);
    expect(shared).toBeLessThan(WORD_LIMIT);
    expect(shared).toBeGreaterThanOrEqual(0.12);
    expect(sameIdea(p(...left), p(...right))).toBeNull();
  });
  it("close vectors of the same model merge it", () => {
    expect(sameIdea(p(...left, near), p(...right, [1, 0.12]))).toBe("meaning");
  });
  it("not close enough, another model, a missing model or one vector only: apart", () => {
    const far = [1, 0.9];
    expect(cosine(near, far)).toBeLessThan(VECTOR_LIMIT);
    expect(sameIdea(p(...left, near), p(...right, far))).toBeNull();
    expect(sameIdea(p(...left, near, "openai:m"), p(...right, near, "google:g"))).toBeNull();
    expect(sameIdea(p(...left, near, null), p(...right, near, null))).toBeNull();
    expect(sameIdea(p(...left, near), p(...right))).toBeNull();
  });
  it("the same vector with no shared words stays apart", () => {
    expect(sameIdea(p("Anchor high", "Open with a big number.", near), p("Sleep well", "Rest locks memory in.", near))).toBeNull();
  });
  it("a veto also beats close vectors", () => {
    expect(sameIdea(p(...left, near), p("Label it", "Never put words on a feeling you notice.", near))).toBeNull();
  });
  it("cosine of unequal sizes or nothing is 0", () => {
    expect(cosine([1], [1, 2])).toBe(0);
    expect(cosine([], [])).toBe(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });
});
