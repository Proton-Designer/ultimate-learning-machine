import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConceptMapView } from "../concept-map";
import { FAILED_WORDS } from "../skill-tree";
import { buildConcepts, type LessonIdea } from "@/lib/self-mastery/concepts/build-concepts";
import type { ConceptMap } from "@/lib/self-mastery/concepts/fetch-concepts";
import { conceptProgress, parseStepKey, stepCounts } from "@/lib/self-mastery/skill/concept-steps";
import type { LessonProgress, Step } from "@/lib/self-mastery/skill/steps";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/app/(app)/library/concepts/actions", () => ({ planConceptMatching: vi.fn(), findMatchingIdeas: vi.fn(), splitConcept: vi.fn() }));

const lesson = (id: string, bookId: string, title: string, claim: string, rank = 0): LessonIdea => ({ lessonId: id, bookId, bookTitle: `Book ${bookId}`, title, claim, quote: "q", page: 1, rank, vector: null, vectorModel: null });
const lessons = [
  lesson("l1", "A", "Space your practice", "Spreading study sessions over days beats cramming them into one."),
  lesson("l2", "B", "Spaced practice beats cramming", "Study spread across several days is remembered better than one cramming session."),
  lesson("l3", "A", "zz1x", "yy1x ww1x", 1),
];
const concepts = buildConcepts(lessons);
const map: ConceptMap = { concepts, matchingAvailable: true, bookCount: 2, lessonCount: 3, withVector: 0, truncated: false };
const p = (step: Step, over: Partial<LessonProgress> = {}): LessonProgress => ({ step, note: null, hasCards: true, hasWhy: true, hasRecall: true, canTry: true, ...over });
const byLesson = new Map([["l1", p(1)], ["l2", p(3)], ["l3", p(0)]]);
const view = (filter: Parameters<typeof ConceptMapView>[0]["filter"] = null, skill: Parameters<typeof ConceptMapView>[0]["skill"] = { status: "ok", byLesson }) => render(<ConceptMapView map={map} skill={skill} filter={filter} />);
const shared = concepts.find((c) => c.bookCount > 1)!;

describe("an idea's step", () => {
  it("a shared idea stands as far as its best lesson, and names it", () => {
    expect(conceptProgress(shared, byLesson)).toMatchObject({ step: 3, source: { lessonId: "l2" } });
    expect(conceptProgress(shared, new Map([["l1", p(2)], ["l2", p(2)]]))!.source.lessonId).toBe(shared.sources[0]!.lessonId);
    expect(conceptProgress(shared, new Map())).toBeNull();
    expect(stepCounts(concepts, byLesson)).toEqual([1, 0, 0, 1, 0]);
  });
  it("the address can only name a real step", () => {
    expect(parseStepKey("recalled")).toBe("recalled");
    for (const bad of [undefined, "", "x", "3", ["seen"]]) expect(parseStepKey(bad)).toBeNull();
  });
});

describe("the skill tree on the map", () => {
  it("each idea shows its step in words with a shape, the book it comes from, and what moves it up with a link", () => {
    view();
    const entry = screen.getAllByTestId("concept").find((e) => e.textContent!.includes("Space your practice"))!;
    const step = within(entry).getByTestId("concept-step");
    expect(step).toHaveTextContent("Recalled");
    expect(step).toHaveTextContent("From your furthest lesson: “Spaced practice beats cramming” in Book B.");
    expect(step).toHaveTextContent("Next: Use it: open the lesson, press Try this");
    expect(within(step).getByTestId("step-mark")).toHaveAttribute("data-step", "3");
    expect(within(step).getByTestId("step-mark")).toHaveAttribute("aria-hidden", "true");
    expect(within(step).getByRole("link", { name: /Open the lesson for/ })).toHaveAttribute("href", "/library/B#lesson-l2");
    const other = screen.getAllByTestId("concept").find((e) => e.textContent!.includes("zz1x"))!;
    expect(within(other).getByTestId("concept-step")).toHaveTextContent("Not started");
    expect(within(other).getByTestId("concept-step")).not.toHaveTextContent("From your furthest lesson");
    expect(within(other).getByRole("link", { name: /Go to review for zz1x/ })).toHaveAttribute("href", "/review");
  });
  it("a very long unbroken title can wrap on a phone: where it sits in a row or a start-aligned column, plain break-words would not shrink it", () => {
    view();
    const entry = screen.getAllByTestId("concept").find((e) => e.textContent!.includes("Space your practice"))!;
    expect(within(entry).getByRole("link", { name: /Space your practice, lesson in/ })).toHaveClass("min-w-0", "[overflow-wrap:anywhere]");
    expect(within(entry).getByText(/From your furthest lesson/)).toHaveClass("[overflow-wrap:anywhere]");
  });
  it("faded is said in words; the top step has nothing next", () => {
    view(null, { status: "ok", byLesson: new Map([["l1", p(2, { note: "faded" })], ["l2", p(0)], ["l3", p(4)]]) });
    expect(screen.getByText("(faded)")).toBeInTheDocument();
    const top = screen.getAllByTestId("concept").find((e) => e.textContent!.includes("zz1x"))!;
    expect(within(top).getByTestId("concept-step")).toHaveTextContent("AppliedTop step: you said you do this now.");
    expect(within(top).queryByRole("link", { name: /Go to review|Open the lesson/ })).toBeNull();
  });
  it("a count per step, each a filter link, and how the steps are earned", () => {
    view();
    const nav = screen.getByRole("navigation", { name: "Show ideas by step" });
    expect(within(nav).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["All (2)", "/library/concepts"],
      ["Not started (1)", "/library/concepts?step=new"],
      ["Seen (0)", "/library/concepts?step=seen"],
      ["Understood (0)", "/library/concepts?step=understood"],
      ["Recalled (1)", "/library/concepts?step=recalled"],
      ["Applied (0)", "/library/concepts?step=applied"],
    ]);
    expect(within(nav).getByRole("link", { name: "All (2)" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("skill-summary")).toHaveTextContent("Reading or scrolling never counts. A step can go down");
  });
  it("filtered: only the ideas at that step, with all counts unchanged", () => {
    view("recalled");
    expect(screen.getAllByTestId("concept")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Recalled (1)" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("link", { name: "All (2)" })).not.toHaveAttribute("aria-current");
  });
  it("a step with nothing says so, with the way back", () => {
    view("applied");
    expect(screen.queryByTestId("concept")).toBeNull();
    expect(screen.getByTestId("skill-none")).toHaveTextContent("No ideas are at this step right now.");
    expect(screen.getByRole("link", { name: "All (2)" })).toBeInTheDocument();
  });
  it("progress that cannot be read is said as a failure: no steps, no counts, the whole map even when a filter was asked", () => {
    view("applied", { status: "failed" });
    expect(screen.getByTestId("skill-failed")).toHaveTextContent(FAILED_WORDS);
    expect(screen.getAllByTestId("concept")).toHaveLength(2);
    expect(screen.queryByTestId("concept-step")).toBeNull();
    expect(screen.queryByTestId("skill-summary")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Not started/);
  });
  it("an empty map has no steps to show", () => {
    render(<ConceptMapView map={{ ...map, concepts: [], lessonCount: 0, bookCount: 0 }} skill={{ status: "ok", byLesson: new Map() }} />);
    expect(screen.queryByTestId("skill-summary")).toBeNull();
  });
});
