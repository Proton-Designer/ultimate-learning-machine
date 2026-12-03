// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/app/(app)/library/[bookId]/scenario-mine-actions", () => ({ setScenarioInMyWork: vi.fn() }));
vi.mock("../own-example", () => ({ OwnExample: () => null }));
vi.mock("../lesson-story", () => ({ LessonStory: () => null }));
vi.mock("../lesson-practice", () => ({ LessonPractice: () => null }));
vi.mock("../provenance-drill-down", () => ({ ProvenanceDrillDown: () => null }));
vi.mock("@/components/promotions/promote-lesson-sheet", () => ({ PromoteLessonSheet: () => null }));

import type { BookDetailLesson, LessonCardState } from "@/lib/self-mastery/types";
import { LessonCard } from "../lesson-card";

const card = (over: Partial<LessonCardState> = {}): LessonCardState => ({ cardId: "k", promptType: "application", paused: false, state: "new", stability: null, lastReviewAt: null, ...over });
const show = (cards: LessonCardState[], hasProfile = true) =>
  render(
    <LessonCard
      lesson={{ id: "l", title: "Space it", coreClaim: "c", mechanism: "m", actionTemplate: null, evidenceStrength: null, provenanceQuote: "q", pageRef: 1, timePlace: null, sourceChunkId: null, sectionTitle: null, memoryStrength: null, cards } as unknown as BookDetailLesson}
      own={{ example: null, hasProfile }}
    />,
  );
afterEach(cleanup);

it("a new scenario question, About you filled in: offered", () => {
  show([card()]);
  expect(screen.getByTestId("scenario-mine")).toBeTruthy();
});
it.each<[string, LessonCardState[], boolean]>([
  ["paused (an adopted idea)", [card({ paused: true })], true],
  ["begun", [card({ state: "review" })], true],
  ["no scenario question", [card({ promptType: "why" })], true],
  ["About you empty", [card()], false],
])("%s: not offered", (_n, cards, hasProfile) => {
  show(cards, hasProfile);
  expect(screen.queryByTestId("scenario-mine")).toBeNull();
});
