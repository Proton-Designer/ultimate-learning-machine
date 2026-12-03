import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// The book page's Read button and the link from a lesson's source passage into the reader.
let detail: Record<string, unknown> = {};
vi.mock("@/lib/self-mastery/get-book-detail", () => ({ getBookDetail: async () => detail }));
vi.mock("../auto-refresh-while-processing", () => ({ AutoRefreshWhileProcessing: () => null }));
const promotionsRead = vi.fn(async (_ids: string[]): Promise<Record<string, unknown>> => ({}));
const triesRead = vi.fn(async (_ids: string[]): Promise<Record<string, unknown>> => ({}));
vi.mock("@/lib/promotions/read", () => ({ getActivePromotionsForLessons: (ids: string[]) => promotionsRead(ids), getTriesForLessons: (ids: string[]) => triesRead(ids) }));
vi.mock("../lesson-card", () => ({ LessonCard: ({ lesson, readerHref, promotion, tries }: { lesson: { id: string }; readerHref: string | null; promotion: unknown; tries: unknown }) => <div data-testid={`lesson-${lesson.id}`} data-reader-href={readerHref ?? ""} data-promotion={JSON.stringify(promotion)} data-tries={JSON.stringify(tries)} /> }));
vi.mock("../retry-book-button", () => ({ RetryBookButton: () => null }));
const { BookDetailView } = await import("../book-detail-view");

const base = {
  id: "b1", title: "Deep Work", author: null, sourceUrl: null, status: "ready", stage: "done", progressPct: 100, createdAt: new Date().toISOString(),
  looksStalled: false, agentWork: null, canRead: true, readProgress: null, lessons: [{ id: "l1", cards: [] }], memoryStrength: 0, errorMessage: null, ingestionMode: "standard",
};

describe("BookDetailView reading", () => {
  beforeEach(() => {
    detail = { ...base };
    promotionsRead.mockReset().mockResolvedValue({});
    triesRead.mockReset().mockResolvedValue({});
  });

  it("each lesson gets what is being tried and what happened before", async () => {
    promotionsRead.mockResolvedValue({ l1: { id: "p1" } });
    triesRead.mockResolvedValue({ l1: [{ id: "p0" }] });
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(screen.getByTestId("lesson-l1")).toHaveAttribute("data-promotion", '{"id":"p1"}');
    expect(screen.getByTestId("lesson-l1")).toHaveAttribute("data-tries", '[{"id":"p0"}]');
    expect(promotionsRead).toHaveBeenCalledWith(["l1"]);
    expect(triesRead).toHaveBeenCalledWith(["l1"]);
    expect(screen.queryByTestId("trying-failed")).toBeNull();
    expect(screen.queryByTestId("tries-failed")).toBeNull();
  });

  it("what is being tried cannot be read: said, and no lesson is shown as untried", async () => {
    promotionsRead.mockRejectedValue(new Error("down"));
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(screen.getByTestId("trying-failed")).toHaveTextContent("couldn't be loaded just now");
    expect(screen.getByTestId("lesson-l1")).toHaveAttribute("data-promotion", '"unknown"');
    expect(screen.queryByTestId("tries-failed")).toBeNull();
  });

  it("the earlier answers cannot be read: said, and the rest stays", async () => {
    triesRead.mockRejectedValue(new Error("down"));
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(screen.getByTestId("tries-failed")).toHaveTextContent("Your earlier check-in answers couldn't be loaded just now.");
    expect(screen.getByTestId("lesson-l1")).toHaveAttribute("data-promotion", "null");
    expect(screen.queryByTestId("trying-failed")).toBeNull();
  });

  it("a readable book has a Read button to /read/<id> and its lessons link into the reader", async () => {
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(screen.getByTestId("read-book")).toHaveAttribute("href", "/read/b1");
    expect(screen.getByTestId("read-book")).toHaveTextContent("Read");
    expect(screen.getByTestId("lesson-l1")).toHaveAttribute("data-reader-href", "/read/b1");
  });

  it("a ready book with lessons offers its podcast", async () => {
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(screen.getByTestId("podcast-link")).toHaveAttribute("href", "/library/b1/podcast");
  });

  it("a book that has been started says Continue with its percentage", async () => {
    detail = { ...base, readProgress: { pct: 63 } };
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(screen.getByTestId("read-book")).toHaveTextContent("Continue · 63%");
  });

  it("a book that cannot be read has no Read button and its lessons do not link into the reader", async () => {
    detail = { ...base, canRead: false };
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(screen.queryByTestId("read-book")).toBeNull();
    expect(screen.getByTestId("lesson-l1")).toHaveAttribute("data-reader-href", "");
  });

  it("a book made only for reading says it has no lesson cards", async () => {
    detail = { ...base, lessons: [], ingestionMode: "reader" };
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(screen.getByText("This book is for reading: it has no lesson cards.")).toBeInTheDocument();
  });

  it("a ready book offers free recall; a book still processing, or with no ideas, does not", async () => {
    const view = render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(screen.getByTestId("recall-link")).toHaveAttribute("href", "/library/b1/recall");
    expect(screen.getByTestId("recall-link")).toHaveTextContent("Write what you remember");
    view.unmount();
    for (const more of [{ status: "processing" }, { status: "failed" }, { lessons: [] }]) {
      detail = { ...base, ...more };
      const other = render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
      expect(screen.queryByTestId("recall-link")).toBeNull();
      other.unmount();
    }
  });
});
