// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("../own-example", () => ({ OwnExample: () => null }));
vi.mock("../lesson-story", () => ({ LessonStory: () => null }));
vi.mock("../lesson-practice", () => ({ LessonPractice: () => null }));
vi.mock("../scenario-mine", () => ({ ScenarioMine: () => null }));
vi.mock("../provenance-drill-down", () => ({ ProvenanceDrillDown: () => null }));
vi.mock("@/components/promotions/promote-lesson-sheet", () => ({ PromoteLessonSheet: () => null }));

import type { BookDetailLesson } from "@/lib/self-mastery/types";
import { AI_EXAMPLE_NOTE, LessonCard } from "../lesson-card";

const lesson = (over: Partial<BookDetailLesson> = {}) => ({ id: "l", title: "Space it", coreClaim: "c", mechanism: "m", actionTemplate: null, evidenceStrength: null, provenanceQuote: "q", pageRef: 1, timePlace: null, sourceChunkId: null, sectionTitle: null, memoryStrength: null, cards: [], ...over }) as unknown as BookDetailLesson;
afterEach(cleanup);

it("an example is shown with the words that the AI wrote it", () => {
  render(<LessonCard lesson={lesson({ aiExample: "A runner adds one minute each week." })} />);
  expect(screen.getByTestId("lesson-example")).toHaveTextContent("A runner adds one minute each week.");
  expect(screen.getByTestId("lesson-example")).toHaveTextContent(AI_EXAMPLE_NOTE);
  expect(AI_EXAMPLE_NOTE).toContain("written by your AI");
});
it("a lesson made from the person's notes shows them as theirs, never as the book's words", () => {
  render(<LessonCard lesson={lesson({ provenanceQuote: "From my notes: start small" })} />);
  expect(screen.getByText("From your notes")).toBeInTheDocument();
  expect(screen.getByText("“start small”")).toBeInTheDocument();
  expect(screen.queryByText("In the book's words")).toBeNull();
  expect(screen.queryByRole("button", { name: "See in context" })).toBeNull();
});
it("without one nothing is said about examples", () => {
  render(<LessonCard lesson={lesson()} />);
  expect(screen.queryByTestId("lesson-example")).toBeNull();
});
it("its words are in the reading time", () => {
  render(<LessonCard lesson={lesson()} />);
  const short = screen.getByTestId("lesson-time").textContent;
  cleanup();
  render(<LessonCard lesson={lesson({ aiExample: `${"word ".repeat(400)}end.` })} />);
  expect(screen.getByTestId("lesson-time").textContent).not.toBe(short);
});
