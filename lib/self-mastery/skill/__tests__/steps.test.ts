import { describe, expect, it } from "vitest";
import { FADED_BELOW, RECALL_TYPES, SPACING_MS, STEPS, lessonProgress, looksRecalled, nextStep, type AnsweredState, type CardFacts, type ReviewRow } from "../steps";
import { cardRetrievability } from "@/lib/self-mastery/memory-strength";

const NOW = new Date("2026-12-01T12:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => NOW.getTime() - days * DAY;
const state = (over: Partial<AnsweredState> = {}): AnsweredState => ({ state: "review", stability: 10, difficulty: 5, dueAt: new Date(ago(-5)).toISOString(), reps: 3, lapses: 0, lastReviewAt: new Date(ago(2)).toISOString(), learningSteps: 0, lastRating: 3, ...over });
const spaced: ReviewRow[] = [{ rating: 3, stateBefore: "new", at: ago(6) }, { rating: 3, stateBefore: "review", at: ago(2) }];
const recall = (over: Partial<CardFacts> = {}): CardFacts => ({ type: "free_recall", state: state(), reviews: spaced, ...over });
const why = (over: Partial<AnsweredState> | null = {}): CardFacts => ({ type: "why", state: over === null ? null : state({ state: "learning", ...over }), reviews: [] });
const application = (s: AnsweredState | null = null): CardFacts => ({ type: "application", state: s, reviews: [] });
const run = (cards: CardFacts[], opts: { applied?: boolean; canTry?: boolean } = {}) => lessonProgress(cards, { applied: false, canTry: true, ...opts }, NOW);

describe("the steps", () => {
  it("their names, in order", () => {
    expect(STEPS.map((s) => s.word)).toEqual(["Not started", "Seen", "Understood", "Recalled", "Applied"]);
    expect(RECALL_TYPES).toEqual(["free_recall", "cloze"]);
    expect([FADED_BELOW, SPACING_MS]).toEqual([0.7, 72_000_000]);
  });
  it("nothing answered: not started, however many cards there are", () => {
    expect(run([]).step).toBe(0);
    expect(run([recall({ state: null, reviews: [] }), why(null), application()]).step).toBe(0);
    expect(run([recall({ state: state({ state: "new", lastRating: null }), reviews: [] })]).step).toBe(0);
  });
  it("any answered question: seen, even answered badly or only the scenario question", () => {
    expect(run([recall({ state: state({ state: "learning", lastRating: 1 }) }), why(null)]).step).toBe(1);
    expect(run([recall({ state: null }), why(null), application(state())]).step).toBe(1);
  });
  it("understood: every why question last answered Good or Easy; Hard, Again or unanswered is not", () => {
    const fresh = recall({ state: state({ state: "learning" }), reviews: [] });
    expect(run([fresh, why({ lastRating: 3 })]).step).toBe(2);
    expect(run([fresh, why({ lastRating: 4 }), why({ lastRating: 3 })]).step).toBe(2);
    for (const lastRating of [1, 2, null]) expect(run([fresh, why({ lastRating })]).step).toBe(1);
    expect(run([fresh, why({}), why(null)]).step).toBe(1);
  });
  it("a lesson without a why question: its recall questions stand in", () => {
    const fresh = state({ state: "learning" });
    expect(run([recall({ state: fresh, reviews: [] })]).step).toBe(2);
    expect(run([recall({ state: fresh, reviews: [] }), recall({ type: "cloze", state: null, reviews: [] })]).step).toBe(1);
    expect(run([application(state())]).step).toBe(1);
  });
  it("recalled: understood, and the recall question went well again on a later day", () => {
    expect(run([recall(), why()]).step).toBe(3);
    expect(run([recall({ type: "cloze" }), why()]).step).toBe(3);
  });
  it("never recalled without understanding first", () => {
    expect(run([recall(), why({ lastRating: 2 })]).step).toBe(1);
  });
  it.each<[string, Partial<CardFacts>]>([
    ["one good answer only (Easy on a new card goes straight to review)", { reviews: [{ rating: 4, stateBefore: "new", at: ago(2) }] }],
    ["the second answer the same day", { reviews: [{ rating: 3, stateBefore: "new", at: ago(2) - 3_600_000 }, { rating: 3, stateBefore: "review", at: ago(2) }] }],
    ["a graduated answer with nothing before it", { reviews: [{ rating: 3, stateBefore: "review", at: ago(2) }] }],
    ["only answers while still learning", { reviews: [{ rating: 3, stateBefore: "new", at: ago(9) }, { rating: 3, stateBefore: "learning", at: ago(2) }] }],
    ["the latest spaced answer was Hard", { reviews: [...spaced, { rating: 2, stateBefore: "review", at: ago(1) }] }],
    ["missed since, then relearned the same day", { reviews: [...spaced, { rating: 1, stateBefore: "review", at: ago(1) }, { rating: 3, stateBefore: "relearning", at: ago(1) + 600_000 }] }],
    ["the card is still relearning", { state: state({ state: "relearning" }) }],
    ["the card was last answered Hard", { state: state({ lastRating: 2 }) }],
    ["a why or scenario card cannot recall", { type: "application" }],
  ])("not recalled: %s", (_label, over) => {
    const p = run([recall(over), why()]);
    expect(p.step).toBeLessThan(3);
  });
  it("the order the reviews arrive in does not matter", () => {
    expect(run([recall({ reviews: [...spaced].reverse() }), why()]).step).toBe(3);
  });
  it("a faded memory goes down to understood, and is said", () => {
    const old = recall({ state: state({ stability: 1, lastReviewAt: new Date(ago(90)).toISOString() }), reviews: [{ rating: 3, stateBefore: "new", at: ago(95) }, { rating: 3, stateBefore: "review", at: ago(90) }] });
    expect(cardRetrievability(old.state, NOW)).toBeLessThan(FADED_BELOW);
    expect(run([old, why()])).toMatchObject({ step: 2, note: "faded" });
    // one recall card still likely is enough
    expect(run([old, recall({ type: "cloze" }), why()])).toMatchObject({ step: 3, note: null });
  });
  it("fading follows the clock: the same facts, later", () => {
    const cards = [recall({ state: state({ stability: 2 }) }), why()];
    expect(lessonProgress(cards, { applied: false, canTry: true }, NOW).step).toBe(3);
    expect(lessonProgress(cards, { applied: false, canTry: true }, new Date(NOW.getTime() + 400 * DAY)).step).toBe(2);
  });
  it("a missed recall is said", () => {
    expect(run([recall({ state: state({ state: "relearning", lastRating: 1 }), reviews: [] }), why()])).toMatchObject({ step: 2, note: "missed" });
  });
  it("applied: the check-in said so, whatever the memory", () => {
    expect(run([], { applied: true }).step).toBe(4);
    expect(run([recall({ state: state({ state: "relearning", lastRating: 1 }) }), why({ lastRating: 1 })], { applied: true })).toMatchObject({ step: 4, note: null });
  });
  it("which cards' reviews are worth reading", () => {
    expect(looksRecalled({ type: "free_recall", state: state() })).toBe(true);
    for (const c of [{ type: "why", state: state() }, { type: "free_recall", state: null }, { type: "free_recall", state: state({ state: "learning" }) }, { type: "free_recall", state: state({ lastRating: 2 }) }]) expect(looksRecalled(c)).toBe(false);
  });
});

describe("what moves an idea up next", () => {
  const next = (cards: CardFacts[], opts: { applied?: boolean; canTry?: boolean } = {}) => nextStep(run(cards, opts));
  it("by step", () => {
    expect(next([recall({ state: null }), why(null)])).toEqual({ text: "Answer one of its questions in a review.", to: "review" });
    expect(next([recall({ state: state({ state: "learning" }) }), why({ lastRating: 1 })])).toEqual({ text: "Answer its why question Good or Easy.", to: "review" });
    expect(next([recall({ state: state({ state: "learning", lastRating: 1 }) })])).toEqual({ text: "Answer its recall question Good or Easy.", to: "review" });
    expect(next([recall({ reviews: [] }), why()])).toEqual({ text: "Get its recall question right again on a later day, when it comes up.", to: "review" });
    expect(next([recall(), why()])).toMatchObject({ to: "lesson", text: expect.stringContaining("press Try this") });
    expect(next([], { applied: true })).toEqual({ text: "Top step: you said you do this now.", to: null });
  });
  it("faded and missed say so", () => {
    expect(nextStep({ ...run([recall({ reviews: [] }), why()]), note: "faded" }).text).toMatch(/faded/);
    expect(nextStep({ ...run([recall({ reviews: [] }), why()]), note: "missed" }).text).toMatch(/missed/);
  });
  it("never promises what cannot be done", () => {
    expect(next([], { canTry: true })).toMatchObject({ to: "lesson", text: expect.stringContaining("It has no questions.") });
    expect(next([], { canTry: false })).toEqual({ text: "It has no questions. It has nothing to try either.", to: null });
    expect(next([recall(), why()], { canTry: false })).toEqual({ text: "This lesson has no action to try, so this is its top step.", to: null });
    expect(next([why()], { canTry: false })).toEqual({ text: "It has no recall question. It has nothing to try either.", to: null });
    expect(next([application(state())])).toMatchObject({ to: "lesson", text: expect.stringContaining("no why or recall question") });
  });
});
