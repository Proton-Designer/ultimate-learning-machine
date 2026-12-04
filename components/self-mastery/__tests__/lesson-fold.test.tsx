// @vitest-environment jsdom
// On the book page a lesson is a short card that opens in place (front end check, Dec 3).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../own-example", () => ({ OwnExample: () => null }));
vi.mock("../lesson-story", () => ({ LessonStory: () => null }));
vi.mock("../lesson-practice", () => ({ LessonPractice: () => <p>practice controls</p> }));
vi.mock("../scenario-mine", () => ({ ScenarioMine: () => null }));
vi.mock("../provenance-drill-down", () => ({ ProvenanceDrillDown: () => null }));
vi.mock("@/components/promotions/promote-lesson-sheet", () => ({ PromoteLessonSheet: () => null }));

import type { BookDetailLesson } from "@/lib/self-mastery/types";
import { LessonCard } from "../lesson-card";

const lesson = { id: "l1", title: "Space it", coreClaim: "Reviews apart last longer.", mechanism: "Because forgetting resets.", actionTemplate: "Come back tomorrow.", evidenceStrength: null, provenanceQuote: "q", pageRef: 1, timePlace: null, sourceChunkId: null, sectionTitle: null, memoryStrength: 0.5, cards: [{ cardId: "c", promptType: "free_recall", state: "review", paused: false }] } as unknown as BookDetailLesson;
const opener = () => screen.getByRole("button", { name: "Open the lesson: Space it" });
const opened = () => screen.queryByText("Because forgetting resets.") !== null;

beforeEach(() => window.history.replaceState(null, "", "/library/b"));
afterEach(cleanup);

describe("a lesson on the book page", () => {
  it("short: the title, the idea and its review strength, with a way to open it", () => {
    render(<LessonCard lesson={lesson} foldable startOpen={false} />);
    expect(screen.getByRole("heading", { name: "Space it" })).toBeTruthy();
    expect(screen.getByText("Reviews apart last longer.")).toBeTruthy();
    expect(screen.getByTestId("lesson-short")).toHaveTextContent("This lesson");
    expect(opened()).toBe(false);
    expect(screen.queryByText("practice controls")).toBeNull();
    expect(opener()).toHaveAttribute("aria-expanded", "false");
  });
  it("opens in place with everything in it, and closes again", () => {
    render(<LessonCard lesson={lesson} foldable startOpen={false} />);
    fireEvent.click(opener());
    expect(opened()).toBe(true);
    expect(screen.getByText("practice controls")).toBeTruthy();
    expect(screen.getByRole("button", { name: "See in context" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close the lesson: Space it" }));
    expect(opened()).toBe(false);
  });
  it("the first one starts open; elsewhere the card is whole as before, with no switch", () => {
    render(<LessonCard lesson={lesson} foldable />);
    expect(opened()).toBe(true);
    cleanup();
    render(<LessonCard lesson={lesson} />);
    expect(opened()).toBe(true);
    expect(screen.queryByRole("button", { name: /the lesson:/ })).toBeNull();
  });
  it("a link to the lesson opens it: on arrival, on the address changing, and on a press from the same page", () => {
    window.history.replaceState(null, "", "/library/b#lesson-l1");
    render(<LessonCard lesson={lesson} foldable startOpen={false} />);
    expect(opened()).toBe(true);
    cleanup();
    window.history.replaceState(null, "", "/library/b");
    render(<LessonCard lesson={lesson} foldable startOpen={false} />);
    act(() => {
      window.history.replaceState(null, "", "/library/b#lesson-l1");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(opened()).toBe(true);
    cleanup();
    window.history.replaceState(null, "", "/library/b");
    render(
      <>
        <a href="#lesson-l1" onClick={(e) => e.preventDefault()}>go</a>
        <a href="#lesson-l12" onClick={(e) => e.preventDefault()}>other</a>
        <LessonCard lesson={lesson} foldable startOpen={false} />
      </>,
    );
    fireEvent.click(screen.getByText("other"));
    expect(opened()).toBe(false);
    fireEvent.click(screen.getByText("go"));
    expect(opened()).toBe(true);
  });
});
