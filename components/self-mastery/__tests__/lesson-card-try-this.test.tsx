import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BookDetailLesson } from "@/lib/self-mastery/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/(app)/personal/promotion-actions", () => ({ promoteLesson: vi.fn(), recordVerdict: vi.fn() }));
vi.mock("../provenance-drill-down", () => ({ ProvenanceDrillDown: () => null }));

const { LessonCard } = await import("../lesson-card");

const lesson = (over: Partial<BookDetailLesson> = {}): BookDetailLesson =>
  ({ id: "22222222-2222-4222-8222-222222222222", title: "Spacing", coreClaim: null, mechanism: null, actionTemplate: "Review a card after lunch.", evidenceStrength: null, provenanceQuote: "q", pageRef: null, sourceChunkId: null, sectionTitle: null, memoryStrength: 0, cards: [], ...over }) as BookDetailLesson;

describe("LessonCard: Try this", () => {
  it("offers the button on a lesson that has a proposed action", () => {
    render(<LessonCard lesson={lesson()} />);
    expect(screen.getByTestId("promote-lesson-trigger")).toBeInTheDocument();
  });

  it("offers nothing on a lesson with no proposed action", () => {
    render(<LessonCard lesson={lesson({ actionTemplate: null })} />);
    expect(screen.queryByTestId("promote-lesson-trigger")).not.toBeInTheDocument();
  });

  it("shows what is already being tried, and no button, when the lesson has an active promotion", () => {
    render(<LessonCard lesson={lesson()} promotion={{ id: "p1", acceptedText: "Ten minutes every morning", dueLabel: "Friday, December 4" }} />);
    expect(screen.getByTestId("promotion-active")).toHaveTextContent("Check in on Friday, December 4");
    expect(screen.queryByTestId("promote-lesson-trigger")).not.toBeInTheDocument();
  });
});
