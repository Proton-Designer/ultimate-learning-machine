import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// The book page's Read button and the link from a lesson's source passage into the reader.
let detail: Record<string, unknown> = {};
vi.mock("@/lib/self-mastery/get-book-detail", () => ({ getBookDetail: async () => detail }));
vi.mock("../auto-refresh-while-processing", () => ({ AutoRefreshWhileProcessing: () => null }));
const promotionsRead = vi.fn(async (_ids: string[]): Promise<Record<string, unknown>> => ({}));
const triesRead = vi.fn(async (_ids: string[]): Promise<Record<string, unknown>> => ({}));
vi.mock("@/lib/promotions/read", () => ({ getActivePromotionsForLessons: (ids: string[]) => promotionsRead(ids), getTriesForLessons: (ids: string[]) => triesRead(ids) }));
vi.mock("../lesson-card", () => ({ LessonCard: ({ lesson, readerHref, promotion, tries, ranking, buildsOn }: { lesson: { id: string }; readerHref: string | null; promotion: unknown; tries: unknown; ranking: unknown; buildsOn: unknown }) => <div data-builds={JSON.stringify(buildsOn)} data-ranking={JSON.stringify(ranking)} data-testid={`lesson-${lesson.id}`} data-reader-href={readerHref ?? ""} data-promotion={JSON.stringify(promotion)} data-tries={JSON.stringify(tries)} /> }));
vi.mock("../retry-book-button", () => ({ RetryBookButton: () => null }));
const rankingRead = vi.fn();
vi.mock("@/lib/self-mastery/ranking/for-book", () => ({ loadRankingForBook: (...a: unknown[]) => rankingRead(...a) }));
vi.mock("../ranking-panel", () => ({ RankingPanel: ({ view, listOrder }: { view: { status: string }; listOrder: boolean }) => <div data-testid="ranking" data-status={view.status} data-list={String(listOrder)} /> }));
const foundationsRead = vi.fn();
vi.mock("@/lib/self-mastery/foundations/for-book", () => ({ loadFoundationsForBook: (...a: unknown[]) => foundationsRead(...a) }));
vi.mock("../foundations-panel", () => ({ FoundationsPanel: ({ view, foundationsOrder }: { view: { status: string }; foundationsOrder: boolean }) => <div data-testid="foundations" data-status={view.status} data-on={String(foundationsOrder)} /> }));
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
    rankingRead.mockReset().mockResolvedValue({ view: { status: "ok" }, byLesson: null });
    foundationsRead.mockReset().mockResolvedValue({ view: { status: "ok" }, needs: null });
  });

  it.each([true, false])("Read with Claude is offered whether or not the book opens in the reader (canRead %s)", async (canRead) => {
    detail = { ...base, canRead };
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(screen.getByTestId("read-with-claude")).toBeInTheDocument();
    expect(screen.queryAllByTestId("read-book")).toHaveLength(canRead ? 1 : 0);
  });

  const shownOrder = () => screen.getAllByTestId(/^lesson-l/).map((e) => e.getAttribute("data-testid"));
  const three = () => (detail = { ...base, lessons: ["l1", "l2", "l3"].map((id) => ({ id, cards: [] })) });
  const ranked = () => rankingRead.mockResolvedValue({ view: { status: "ok" }, byLesson: new Map([["l1", { tier: "nice", reason: "n" }], ["l3", { tier: "core", reason: "c" }]]) });

  it("a ranked book shows core ideas first and each its group; the one added since says so", async () => {
    three();
    ranked();
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(shownOrder()).toEqual(["lesson-l3", "lesson-l1", "lesson-l2"]);
    expect(screen.getByTestId("lesson-l3")).toHaveAttribute("data-ranking", '{"tier":"core","reason":"c"}');
    expect(screen.getByTestId("lesson-l2")).toHaveAttribute("data-ranking", '"unranked"');
    expect(rankingRead).toHaveBeenCalledWith("b1", ["l1", "l2", "l3"]);
  });

  it("the list order can be chosen: the groups stay shown", async () => {
    three();
    ranked();
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library", listOrder: true }));
    expect(shownOrder()).toEqual(["lesson-l1", "lesson-l2", "lesson-l3"]);
    expect(screen.getByTestId("lesson-l1")).toHaveAttribute("data-ranking", '{"tier":"nice","reason":"n"}');
    expect(screen.getByTestId("ranking")).toHaveAttribute("data-list", "true");
  });

  it.each(["ok", "failed", "not_set_up"])("without a saved ranking (%s) the list order stays and no lesson claims anything", async (status) => {
    three();
    rankingRead.mockResolvedValue({ view: { status }, byLesson: null });
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(shownOrder()).toEqual(["lesson-l1", "lesson-l2", "lesson-l3"]);
    expect(screen.getByTestId("lesson-l1")).toHaveAttribute("data-ranking", "null");
    expect(screen.getByTestId("ranking")).toHaveAttribute("data-status", status);
  });

  it("foundations first, only when asked for: each idea after what it builds on, within the usual order, and each told what that is", async () => {
    three();
    ranked();
    detail = { ...base, lessons: ["l1", "l2", "l3"].map((id) => ({ id, title: `T ${id}`, cards: [] })) };
    foundationsRead.mockResolvedValue({ view: { status: "ok" }, needs: new Map([["l3", ["l2"]]]) });
    const first = render(await BookDetailView({ bookId: "b1", libraryHref: "/library" }));
    expect(shownOrder()).toEqual(["lesson-l3", "lesson-l1", "lesson-l2"]);
    expect(screen.getByTestId("lesson-l3")).toHaveAttribute("data-builds", '[{"id":"l2","title":"T l2"}]');
    expect(screen.getByTestId("lesson-l1")).toHaveAttribute("data-builds", "null");
    expect(screen.getByTestId("foundations")).toHaveAttribute("data-on", "false");
    first.unmount();
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library", foundationsOrder: true }));
    expect(shownOrder()).toEqual(["lesson-l2", "lesson-l3", "lesson-l1"]);
    expect(screen.getByTestId("foundations")).toHaveAttribute("data-on", "true");
  });

  it.each([null, new Map()])("asked for with nothing to order by (%s), the usual order stays and the page doesn't claim otherwise", async (needs) => {
    three();
    foundationsRead.mockResolvedValue({ view: { status: "ok" }, needs });
    render(await BookDetailView({ bookId: "b1", libraryHref: "/library", foundationsOrder: true }));
    expect(shownOrder()).toEqual(["lesson-l1", "lesson-l2", "lesson-l3"]);
    expect(screen.getByTestId("foundations")).toHaveAttribute("data-on", "false");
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
