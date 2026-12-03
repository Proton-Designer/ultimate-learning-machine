import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// The book page offers to write scenario questions only for a ready book with lessons that have none.
let detail: Record<string, unknown> = {};
const count = vi.fn();
vi.mock("@/lib/self-mastery/get-book-detail", () => ({ getBookDetail: async () => detail }));
vi.mock("@/lib/self-mastery/count-missing-scenarios", () => ({ countLessonsWithoutScenario: count }));
vi.mock("@/app/(app)/library/scenario-actions", () => ({ writeScenarioQuestions: vi.fn() }));
vi.mock("@/lib/promotions/read", () => ({ getActivePromotionsForLessons: async () => ({}), getTriesForLessons: async () => ({}) }));
vi.mock("../auto-refresh-while-processing", () => ({ AutoRefreshWhileProcessing: () => null }));
vi.mock("../lesson-card", () => ({ LessonCard: () => null }));
vi.mock("../retry-book-button", () => ({ RetryBookButton: () => null }));
const { BookDetailView } = await import("../book-detail-view");

const base = {
  id: "b1", title: "Deep Work", author: null, sourceUrl: null, status: "ready", stage: "done", progressPct: 100, createdAt: new Date().toISOString(),
  looksStalled: false, agentWork: null, canRead: false, readProgress: null, lessons: [{ id: "l1", cards: [] }], memoryStrength: 0, errorMessage: null, ingestionMode: "standard",
};
const show = async () => render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));

describe("BookDetailView scenario questions", () => {
  beforeEach(() => {
    detail = { ...base };
    count.mockReset();
  });

  it("offers to write them when lessons have none", async () => {
    count.mockResolvedValue(3);
    await show();
    expect(count).toHaveBeenCalledWith("b1");
    expect(screen.getByTestId("scenario-writer")).toHaveTextContent("3 ideas in this book have no scenario question");
  });

  it("no offer when every lesson has one", async () => {
    count.mockResolvedValue(0);
    await show();
    expect(screen.queryByTestId("scenario-writer")).toBeNull();
  });

  it("no offer, and the page still shows, when the number cannot be read", async () => {
    count.mockImplementation(async () => {
      throw new Error("read failed");
    });
    await show();
    expect(screen.queryByTestId("scenario-writer")).toBeNull();
    expect(screen.getByText("Deep Work", { selector: "h1" })).toBeInTheDocument();
  });

  it.each([
    ["a book still processing", { status: "processing" }],
    ["a failed book", { status: "failed" }],
    ["a book with no lessons", { lessons: [] }],
  ])("%s is not even counted", async (_n, over) => {
    detail = { ...base, ...over };
    await show();
    expect(count).not.toHaveBeenCalled();
  });
});
