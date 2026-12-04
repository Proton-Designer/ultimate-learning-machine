import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The book page's AI tools sit in one fold, so the lessons come first.
const ranking = vi.fn();
const foundations = vi.fn();
vi.mock("@/lib/self-mastery/get-book-detail", () => ({
  getBookDetail: async () => ({
    id: "b1", title: "Deep Work", author: null, sourceUrl: null, status: "ready", stage: "done", progressPct: 100, createdAt: new Date().toISOString(),
    looksStalled: false, agentWork: null, canRead: false, readProgress: null, lessons: [{ id: "l1", title: "One", cards: [] }], memoryStrength: 0, errorMessage: null, ingestionMode: "standard",
  }),
}));
vi.mock("@/lib/self-mastery/ranking/for-book", () => ({ loadRankingForBook: ranking }));
vi.mock("@/lib/self-mastery/foundations/for-book", () => ({ loadFoundationsForBook: foundations }));
vi.mock("@/lib/self-mastery/own-context/for-book", () => ({ loadOwnExamples: async () => () => null }));
vi.mock("@/lib/self-mastery/count-missing-scenarios", () => ({ countLessonsWithoutScenario: async () => 1 }));
vi.mock("@/lib/promotions/read", () => ({ getActivePromotionsForLessons: async () => ({}), getTriesForLessons: async () => ({}) }));
vi.mock("@/app/(app)/library/scenario-actions", () => ({ writeScenarioQuestions: vi.fn() }));
vi.mock("@/app/(app)/library/[bookId]/ranking-actions", () => ({ rankBookIdeas: vi.fn() }));
vi.mock("@/app/(app)/library/[bookId]/foundations-actions", () => ({ findBookFoundations: vi.fn() }));
vi.mock("../lesson-card", () => ({ LessonCard: () => <p>LESSON</p> }));
const { BookDetailView } = await import("../book-detail-view");

const rankingOk = { view: { status: "ok", rankedOn: null, unranked: 0, lowered: 0, ranked: 0, ideas: 1, hasKey: false }, byLesson: null };
const foundationsOk = { view: { status: "ok", foundOn: null, links: 0, dropped: 0, added: 0, ideas: 1, hasKey: false }, needs: null };
const show = async (props: { listOrder?: boolean; foundationsOrder?: boolean } = {}) => render(await BookDetailView({ bookId: "b1", libraryHref: "/library", ...props }));
const fold = () => screen.getByTestId("book-tools");

beforeEach(() => {
  ranking.mockReset().mockResolvedValue(rankingOk);
  foundations.mockReset().mockResolvedValue(foundationsOk);
});

describe("the AI tools of a book page", () => {
  it("scenario questions, core ideas and foundations are in one fold that starts closed, before the lessons", async () => {
    await show();
    expect(fold()).not.toHaveAttribute("open");
    for (const id of ["scenario-writer", "ranking", "foundations"]) expect(fold()).toContainElement(screen.getByTestId(id));
    expect(fold().querySelector("summary")).toHaveTextContent("Tools for this bookScenario questions, core ideas, foundations.");
    expect(fold().compareDocumentPosition(screen.getByText("LESSON")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fold()).not.toContainElement(screen.getByText("LESSON"));
  });
  it("says when the lessons are shown in another order than the list", async () => {
    ranking.mockResolvedValue({ view: { ...rankingOk.view, rankedOn: "1 December 2026", ranked: 1 }, byLesson: new Map([["l1", { tier: "core", reason: "r" }]]) });
    await show();
    expect(fold().querySelector("summary")).toHaveTextContent("The lessons are shown core ideas first.");
  });
  it.each([{ listOrder: true }, { foundationsOrder: true }])("starts open for a person who just chose an order (%o)", async (props) => {
    await show(props);
    expect(fold()).toHaveAttribute("open");
  });
  it.each([
    ["the ranking", () => ranking.mockResolvedValue({ view: { status: "failed" }, byLesson: null })],
    ["foundations", () => foundations.mockResolvedValue({ view: { status: "failed" }, needs: null })],
  ])("starts open when %s couldn't be read: a failed read is not tucked away", async (_name, fail) => {
    fail();
    await show();
    expect(fold()).toHaveAttribute("open");
  });
});
