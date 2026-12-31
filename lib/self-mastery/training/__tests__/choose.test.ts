import { describe, expect, it } from "vitest";
import { answeredSince, chooseTraining, practiceState, type TrainingCard } from "../choose";
import { MAX_CARDS, NEW_PRACTICES_A_DAY } from "../shape";

const NOW = new Date("2026-12-31T18:00:00Z");
const card = (lesson: string, kind: "recall" | "scenario" = "recall", more: Partial<TrainingCard> = {}): TrainingCard => ({
  cardId: `${lesson}-${kind}`, lessonId: lesson, kind, state: "new", dueAt: null, stability: null, lastRating: null, reps: 0, lastReviewAt: null, ...more,
});
const answered = (lesson: string, kind: "recall" | "scenario" = "recall", more: Partial<TrainingCard> = {}) =>
  card(lesson, kind, { state: "review", dueAt: "2027-01-10T00:00:00Z", stability: 5, lastRating: 3, reps: 1, lastReviewAt: "2026-12-29T12:00:00Z", ...more });
const ids = (cards: TrainingCard[]) => cards.map((c) => c.cardId);
const none = new Set<string>();

describe("today's training cards", () => {
  it("starts at most the day's number of practices, in order, with the recall question first", () => {
    const cards = Array.from({ length: 9 }, (_, i) => [card(`p${i}`, "scenario"), card(`p${i}`)]).flat();
    expect(ids(chooseTraining(cards, none, NOW).fresh)).toEqual(Array.from({ length: NEW_PRACTICES_A_DAY }, (_, i) => `p${i}-recall`));
  });
  it("a second sitting on the same day starts only what is left of the day's number", () => {
    const today = ["a", "b", "c"].map((l) => answered(l, "recall", { lastReviewAt: "2026-12-31T15:00:00Z" }));
    const cards = [...today, ...["d", "e", "f", "g"].map((l) => card(l))];
    expect(ids(chooseTraining(cards, new Set(ids(today)), NOW).fresh)).toEqual(["d-recall", "e-recall"]);
  });
  it("the scenario question comes on a later day, once recall went well, and doesn't use up a new practice", () => {
    const scenario = card("a", "scenario");
    expect(ids(chooseTraining([answered("a"), scenario], none, NOW).fresh)).toEqual(["a-scenario"]);
    expect(chooseTraining([answered("a"), scenario], new Set(["a-recall"]), NOW).fresh).toEqual([]);
    expect(chooseTraining([answered("a", "recall", { lastRating: 1 }), scenario], none, NOW).fresh).toEqual([]);
    const five = Array.from({ length: 5 }, (_, i) => card(`n${i}`));
    expect(chooseTraining([answered("a"), scenario, ...five], none, NOW).fresh).toHaveLength(6);
  });
  it("a practice with only a scenario question can start", () => {
    expect(ids(chooseTraining([card("a", "scenario")], none, NOW).fresh)).toEqual(["a-scenario"]);
  });
  it("due cards come first, longest waiting first, and the session never passes its limit", () => {
    const due = Array.from({ length: MAX_CARDS + 5 }, (_, i) => answered(`d${i}`, "recall", { dueAt: new Date(NOW.getTime() - i * 60_000).toISOString() }));
    const got = chooseTraining([...due, card("new")], none, NOW);
    expect(got.due).toHaveLength(MAX_CARDS);
    expect(got.due[0]!.cardId).toBe(`d${MAX_CARDS + 4}-recall`);
    expect(got.fresh).toEqual([]);
    expect(chooseTraining([answered("later")], none, NOW).due).toEqual([]);
  });
});

describe("progress", () => {
  it("new, learning, solid: solid only when every card of the practice holds", () => {
    expect(practiceState([card("a"), card("a", "scenario")])).toBe("new");
    expect(practiceState([answered("a", "recall", { stability: 40 }), card("a", "scenario")])).toBe("learning");
    expect(practiceState([answered("a", "recall", { stability: 40 }), answered("a", "scenario", { stability: 20.9 })])).toBe("learning");
    expect(practiceState([answered("a", "recall", { stability: 40 }), answered("a", "scenario", { stability: 21 })])).toBe("solid");
  });
  it("today's practices: one card of each, the shakiest first", () => {
    const at = { lastReviewAt: "2026-12-31T15:00:00Z" };
    const cards = [answered("a", "recall", { ...at, stability: 9 }), answered("b", "recall", { ...at, stability: 6 }), answered("b", "scenario", { ...at, stability: 2 }), answered("old")];
    expect(ids(answeredSince(cards, new Date("2026-12-31T06:00:00Z")))).toEqual(["b-scenario", "a-recall"]);
  });
});
