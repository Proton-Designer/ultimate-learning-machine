import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { LibraryBook } from "@/lib/self-mastery/types";

const getLibrary = vi.fn();
const getDueSummary = vi.fn();
const ingestionAvailable = vi.fn();
const getRecap = vi.fn();
vi.mock("@/lib/self-mastery/ingestion-availability", () => ({
  isIngestionAvailable: () => ingestionAvailable(),
  INGESTION_UNAVAILABLE_MESSAGE: "Adding books isn't available right now: the service that turns a book into lesson cards isn't running. Your library and your reviews still work.",
}));
vi.mock("@/components/upload/upload-book-dialog", () => ({
  UploadBookDialog: () => <button type="button" data-testid="add-book-trigger">Add a book</button>,
}));
const getDueCheckIns = vi.fn();
vi.mock("@/lib/promotions/read", () => ({ getDueCheckIns: () => getDueCheckIns() }));
vi.mock("@/app/(app)/personal/promotion-actions", () => ({ promoteLesson: vi.fn(), recordVerdict: vi.fn() }));
vi.mock("@/lib/self-mastery/get-library", () => ({ getSelfMasteryLibrary: () => getLibrary() }));
vi.mock("@/lib/self-mastery/get-weekly-recap", () => ({ getWeeklyRecapForCaller: () => getRecap() }));
vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({ getDueSummary: () => getDueSummary() }));
vi.mock("@/app/(app)/library/book-actions", () => ({ renameBook: vi.fn(), deleteBook: vi.fn() }));
vi.mock("@/app/(app)/personal/self-mastery-actions", () => ({ retryBookIngestion: vi.fn() }));
vi.mock("@/app/(app)/library/search-actions", () => ({ searchMyLibrary: vi.fn() }));
vi.mock("@/app/(app)/personal/teach-back-actions", () => ({ getTeachableLessons: vi.fn(), submitTeachBack: vi.fn(), getLessonFeedbackState: vi.fn(), markLessonFeedbackSeen: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/library" }));
vi.mock("../session/retrieval-session-overlay", () => ({ RetrievalSessionOverlay: () => null }));
vi.mock("@/app/(app)/library/life-lesson-actions", () => ({ makeLifeLessonDraft: vi.fn(), addLifeLesson: vi.fn() }));
vi.mock("../auto-refresh-while-processing", () => ({ AutoRefreshWhileProcessing: ({ active }: { active: boolean }) => <span data-testid="auto-refresh" data-active={String(active)} /> }));

const loadMasteredMarks = vi.fn(async (_ids: string[]) => ({ mastered: new Map<string, string>(), timeZone: "UTC" }));
vi.mock("@/lib/self-mastery/book-test/for-book", () => ({ loadMasteredMarks: (ids: string[]) => loadMasteredMarks(ids) }));

const { SelfMasteryLibrary, continueReading } = await import("../self-mastery-library");

const book = (over: Partial<LibraryBook>): LibraryBook =>
  ({
    id: "11111111-1111-4111-8111-111111111111", title: "A Book", author: "An Author", status: "ready", stage: "done", progressPct: 100, lessonCount: 4,
    coverHue: 200, createdAt: new Date().toISOString(), readyAt: new Date().toISOString(), errorMessage: null, ingestionMode: "standard",
    readerStatus: "none", readerWordCount: null, readerSource: "pdf", canRead: false, readProgress: null, memoryStrength: 0.5, ...over,
  }) as unknown as LibraryBook;

const summary = { dueCount: 3, newCount: 0, sessionDueCount: 3, sessionNewCount: 0, newAllowanceSpent: false, estimatedMinutes: 2, hasBooks: true };

beforeEach(() => {
  getLibrary.mockReset();
  getDueSummary.mockReset();
  ingestionAvailable.mockReset();
  ingestionAvailable.mockResolvedValue(true);
  getRecap.mockReset();
  getRecap.mockResolvedValue({ kind: "too_little", weekStart: "2026-11-22", weekEnd: "2026-11-28", reviews: 0, daysStudied: 0, needed: 10 });
  getDueCheckIns.mockReset();
  getDueCheckIns.mockResolvedValue([]);
});

describe("SelfMasteryLibrary", () => {
  it("'My lesson' sits in the tools, with or without books: a dialog, not a page", async () => {
    getDueSummary.mockResolvedValue(summary);
    getLibrary.mockResolvedValue([]);
    render(await SelfMasteryLibrary());
    const tools = screen.getByRole("navigation", { name: "Library tools" });
    const trigger = within(tools).getByTestId("life-lesson-trigger");
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger).toHaveTextContent("My lesson");
  });
  it("the 'My life lessons' book reads 'From your life' with its lesson count, never 'PDF'", async () => {
    getDueSummary.mockResolvedValue(summary);
    getLibrary.mockResolvedValue([book({ title: "My life lessons", author: null, readerSource: null, readerSourceUrl: "ulm:life-lessons", readerStatus: "failed", lessonCount: 2 } as Partial<LibraryBook>)]);
    render(await SelfMasteryLibrary());
    const meta = screen.getByTestId("book-meta");
    expect(meta).toHaveTextContent("From your life · 2 lessons");
    expect(meta).not.toHaveTextContent("PDF");
  });
  it("a ready book gives the way to the concept map and to the stories; no ready book, neither", async () => {
    getDueSummary.mockResolvedValue(summary);
    getLibrary.mockResolvedValue([book({})]);
    const first = render(await SelfMasteryLibrary());
    expect(screen.getByTestId("stories-link")).toHaveAttribute("href", "/library/stories");
    expect(screen.getByTestId("concept-map-link")).toHaveAttribute("href", "/library/concepts");
    first.unmount();
    getLibrary.mockResolvedValue([book({ status: "processing" })]);
    render(await SelfMasteryLibrary());
    expect(screen.queryByTestId("stories-link")).toBeNull();
    expect(screen.queryByTestId("concept-map-link")).toBeNull();
  });
  it("a mastered book carries the mark and its date; another one doesn't; only ready books are asked about", async () => {
    getDueSummary.mockResolvedValue(summary);
    getLibrary.mockResolvedValue([book({}), book({ id: "22222222-2222-4222-8222-222222222222", title: "Other" }), book({ id: "33333333-3333-4333-8333-333333333333", status: "processing" })]);
    loadMasteredMarks.mockResolvedValueOnce({ mastered: new Map([["11111111-1111-4111-8111-111111111111", "2026-12-03T10:00:00Z"]]), timeZone: "UTC" });
    render(await SelfMasteryLibrary());
    expect(screen.getAllByTestId("book-mastered-mark")).toHaveLength(1);
    expect(screen.getByTestId("book-mastered-mark")).toHaveTextContent("Mastered · 3 Dec 2026");
    expect(loadMasteredMarks).toHaveBeenLastCalledWith(["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"]);
  });
  it("a mark's date is the person's own day, not the server's", async () => {
    getDueSummary.mockResolvedValue(summary);
    getLibrary.mockResolvedValue([book({})]);
    loadMasteredMarks.mockResolvedValueOnce({ mastered: new Map([["11111111-1111-4111-8111-111111111111", "2026-12-03T23:30:00Z"]]), timeZone: "Asia/Dubai" });
    render(await SelfMasteryLibrary());
    expect(screen.getByTestId("book-mastered-mark")).toHaveTextContent("Mastered · 4 Dec 2026");
    expect(screen.queryByTestId("mastered-marks-failed")).toBeNull();
  });
  it("marks that could not be read are said so, never shown as not mastered", async () => {
    getDueSummary.mockResolvedValue(summary);
    getLibrary.mockResolvedValue([book({})]);
    loadMasteredMarks.mockResolvedValueOnce({ mastered: new Map<string, string>(), timeZone: "UTC", failed: true } as never);
    render(await SelfMasteryLibrary());
    expect(screen.getByTestId("mastered-marks-failed")).toHaveTextContent("Mastered marks couldn't be loaded just now. Reload to try again.");
    expect(screen.getByRole("list", { name: "Books" })).toBeInTheDocument();
  });
  it("an empty library says so plainly: no grid, no review card, no broken buttons", async () => {
    getLibrary.mockResolvedValue([]);
    getDueSummary.mockResolvedValue({ ...summary, dueCount: 0, sessionDueCount: 0, hasBooks: false });
    render(await SelfMasteryLibrary());
    expect(screen.getByRole("heading", { level: 1, name: "Library" })).toBeInTheDocument();
    expect(screen.getByTestId("library-empty")).toHaveTextContent("Your library is empty");
    expect(screen.queryByRole("list", { name: "Books" })).not.toBeInTheDocument();
    expect(screen.queryByText(/due/)).not.toBeInTheDocument();
    expect(screen.getByTestId("auto-refresh")).toHaveAttribute("data-active", "false");
  });

  it("shows each book as a link to its page, with lesson count and memory strength when ready", async () => {
    getLibrary.mockResolvedValue([book({ id: "22222222-2222-4222-8222-222222222222", title: "Thinking Fast", lessonCount: 1 })]);
    getDueSummary.mockResolvedValue(summary);
    render(await SelfMasteryLibrary());
    const list = screen.getByRole("list", { name: "Books" });
    const link = within(list).getByRole("link", { name: /Thinking Fast/ });
    expect(link).toHaveAttribute("href", "/library/22222222-2222-4222-8222-222222222222");
    expect(within(list).getByTestId("book-meta")).toHaveTextContent("1 lesson");
    expect(within(list).getByRole("button", { name: /rename/i })).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: /delete/i })).toBeInTheDocument();
  });

  it("offers the review session when cards are due, and keeps refreshing while a book is processing", async () => {
    getLibrary.mockResolvedValue([book({}), book({ id: "33333333-3333-4333-8333-333333333333", status: "processing", stage: "chunking", progressPct: 30 })]);
    getDueSummary.mockResolvedValue(summary);
    render(await SelfMasteryLibrary());
    expect(screen.getByText("3 cards due, ~2 min")).toBeInTheDocument();
    expect(screen.getByTestId("auto-refresh")).toHaveAttribute("data-active", "true");
  });

  it("a failed book shows its error and a retry, never a lesson count", async () => {
    getLibrary.mockResolvedValue([book({ status: "failed", stage: "failed", errorMessage: "This PDF is password-protected." })]);
    getDueSummary.mockResolvedValue({ ...summary, dueCount: 0, sessionDueCount: 0 });
    render(await SelfMasteryLibrary());
    expect(screen.getByTestId("book-error")).toHaveTextContent("password-protected");
    expect(screen.getByTestId("book-error")).toHaveClass("[overflow-wrap:anywhere]"); // a long unbroken word in it wraps on a phone
    expect(screen.getByText("Couldn't process")).toBeInTheDocument();
    expect(screen.queryByTestId("book-meta")).not.toBeInTheDocument();
  });

  it("with no due summary (not signed in a way the card can use) it still lists the books", async () => {
    getLibrary.mockResolvedValue([book({})]);
    getDueSummary.mockResolvedValue(null);
    render(await SelfMasteryLibrary());
    expect(screen.getByRole("list", { name: "Books" })).toBeInTheDocument();
  });

  it("offers Explain it back only for books that are ready", async () => {
    getLibrary.mockResolvedValue([book({ title: "Ready One" }), book({ id: "33333333-3333-4333-8333-333333333333", title: "Still Processing", status: "processing", stage: "chunking", progressPct: 30 })]);
    getDueSummary.mockResolvedValue(summary);
    render(await SelfMasteryLibrary());
    const panel = screen.getByRole("heading", { name: "Explain it back" }).parentElement as HTMLElement;
    expect(within(panel).getByRole("button", { name: "Ready One" })).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Still Processing" })).not.toBeInTheDocument();
  });

  it("shows no Explain it back panel when no book is ready", async () => {
    getLibrary.mockResolvedValue([book({ status: "failed", stage: "failed", errorMessage: "x" })]);
    getDueSummary.mockResolvedValue(summary);
    render(await SelfMasteryLibrary());
    expect(screen.queryByRole("heading", { name: "Explain it back" })).not.toBeInTheDocument();
  });

  it("offers search once there is a book, and not on an empty library", async () => {
    getLibrary.mockResolvedValue([book({})]);
    getDueSummary.mockResolvedValue(summary);
    const { unmount } = render(await SelfMasteryLibrary());
    expect(screen.getByRole("textbox", { name: "Search your library" })).toBeInTheDocument();
    unmount();
    getLibrary.mockResolvedValue([]);
    getDueSummary.mockResolvedValue({ ...summary, hasBooks: false });
    render(await SelfMasteryLibrary());
    expect(screen.queryByRole("textbox", { name: "Search your library" })).not.toBeInTheDocument();
  });

  describe("the Add a book button", () => {
    it("shows in the empty library: once next to the title and once in the empty state", async () => {
      getLibrary.mockResolvedValue([]);
      getDueSummary.mockResolvedValue({ ...summary, dueCount: 0, sessionDueCount: 0, hasBooks: false });
      render(await SelfMasteryLibrary());
      expect(screen.getAllByRole("button", { name: "Add a book" })).toHaveLength(2);
      expect(within(screen.getByTestId("library-empty")).getByRole("button", { name: "Add a book" })).toBeInTheDocument();
      expect(screen.queryByTestId("adding-unavailable")).not.toBeInTheDocument();
    });

    it("shows once, next to the title, on a library with books", async () => {
      getLibrary.mockResolvedValue([book({})]);
      getDueSummary.mockResolvedValue(summary);
      render(await SelfMasteryLibrary());
      expect(screen.getAllByRole("button", { name: "Add a book" })).toHaveLength(1);
      expect(screen.queryByTestId("adding-unavailable")).not.toBeInTheDocument();
    });

    it("when processing is not running, shows the plain message and no button, on an empty and on a full library", async () => {
      ingestionAvailable.mockResolvedValue(false);
      getDueSummary.mockResolvedValue(summary);
      for (const books of [[], [book({})]]) {
        getLibrary.mockResolvedValue(books);
        const { unmount } = render(await SelfMasteryLibrary());
        expect(screen.queryByRole("button", { name: "Add a book" })).not.toBeInTheDocument();
        expect(screen.getByTestId("adding-unavailable")).toHaveTextContent("Adding books isn't available right now");
        unmount();
      }
    });
  });

  describe("check-ins", () => {
    it("shows the check-in cards that are due, above the books", async () => {
      getLibrary.mockResolvedValue([book({})]);
      getDueSummary.mockResolvedValue(summary);
      getDueCheckIns.mockResolvedValue([{ id: "p1", lessonId: "l1", lessonTitle: "Spacing", acceptedText: "Review a card after lunch", startedLabel: "Tuesday, December 1", timesDeferred: 0, answered: 0 }]);
      render(await SelfMasteryLibrary());
      expect(screen.getByTestId("verdict-due-list")).toHaveTextContent("Review a card after lunch");
      expect(screen.getByRole("list", { name: "Books" })).toBeInTheDocument();
    });

    it("shows nothing when nothing is due", async () => {
      getLibrary.mockResolvedValue([book({})]);
      getDueSummary.mockResolvedValue(summary);
      render(await SelfMasteryLibrary());
      expect(screen.queryByTestId("verdict-due-list")).not.toBeInTheDocument();
    });

    it("a failed read of the check-ins does not take the library down, and is said: never shown as nothing due", async () => {
      getLibrary.mockResolvedValue([book({})]);
      getDueSummary.mockResolvedValue(summary);
      getDueCheckIns.mockRejectedValue(new Error("db down"));
      render(await SelfMasteryLibrary());
      expect(screen.getByRole("list", { name: "Books" })).toBeInTheDocument();
      expect(screen.queryByTestId("verdict-due-list")).not.toBeInTheDocument();
      expect(screen.getByTestId("check-ins-failed")).toHaveTextContent("Check-ins couldn't be loaded just now. Reload to try again.");
    });
  });

  describe("reading", () => {
    it("'Import to read' is beside 'Add a book' on a full library and in the empty one (twice: header and empty state)", async () => {
      getDueSummary.mockResolvedValue(summary);
      getLibrary.mockResolvedValue([book({})]);
      const full = render(await SelfMasteryLibrary());
      expect(screen.getAllByTestId("import-to-read-trigger")).toHaveLength(1);
      full.unmount();
      getLibrary.mockResolvedValue([]);
      render(await SelfMasteryLibrary());
      expect(screen.getAllByTestId("import-to-read-trigger")).toHaveLength(2);
    });

    it("'Import to read' stays when processing is not running: reading needs no processing service", async () => {
      ingestionAvailable.mockResolvedValue(false);
      getDueSummary.mockResolvedValue(summary);
      getLibrary.mockResolvedValue([book({})]);
      render(await SelfMasteryLibrary());
      expect(screen.queryByTestId("add-book-trigger")).toBeNull();
      expect(screen.getAllByTestId("import-to-read-trigger")).toHaveLength(1);
    });

    it("a book that can be read has a Read link to /read/<id>; one that has been started says Continue with its percentage; one that cannot be read has none", async () => {
      getDueSummary.mockResolvedValue(summary);
      getLibrary.mockResolvedValue([
        book({ id: "22222222-2222-4222-8222-222222222222", title: "Fresh", canRead: true, readProgress: null }),
        book({ id: "33333333-3333-4333-8333-333333333333", title: "Started", canRead: true, readProgress: { pct: 42 } as never }),
        book({ id: "44444444-4444-4444-8444-444444444444", title: "Not readable", canRead: false }),
      ]);
      render(await SelfMasteryLibrary());
      const links = screen.getAllByTestId("read-book");
      expect(links).toHaveLength(2);
      expect(links[0]).toHaveAttribute("href", "/read/22222222-2222-4222-8222-222222222222");
      expect(links[0]).toHaveTextContent("Read");
      expect(links[1]).toHaveAttribute("href", "/read/33333333-3333-4333-8333-333333333333");
      expect(links[1]).toHaveTextContent("Continue · 42%");
    });
  });

  it("the books come right after the review card; the other things and last week after them", async () => {
    getLibrary.mockResolvedValue([book({})]);
    getDueSummary.mockResolvedValue(summary);
    render(await SelfMasteryLibrary());
    const list = screen.getByRole("list", { name: "Books" });
    const comesBefore = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(comesBefore(screen.getByText("3 cards due, ~2 min"), list)).toBe(true);
    for (const id of ["concept-map-link", "stories-link", "ask-link", "shared-link", "weekly-recap-card"]) expect(comesBefore(list, screen.getByTestId(id)), id).toBe(true);
    expect(screen.getByTestId("weekly-recap-card")).toHaveTextContent("Last week");
  });
  it("a book's card says where it came from", async () => {
    getDueSummary.mockResolvedValue(summary);
    getLibrary.mockResolvedValue([book({ readerSource: "url", readerSourceUrl: "https://example.com/essay" }), book({ id: "22222222-2222-4222-8222-222222222222", readerSource: "url", readerSourceUrl: "podcast:" })]);
    render(await SelfMasteryLibrary());
    const list = screen.getByRole("list", { name: "Books" });
    expect(list).toHaveTextContent("Web page · 4 lessons");
    expect(list).toHaveTextContent("Podcast · 4 lessons");
  });
  it("says what tells 'Add a book' from 'Import to read', where both are offered", async () => {
    getLibrary.mockResolvedValue([book({})]);
    getDueSummary.mockResolvedValue(summary);
    const first = render(await SelfMasteryLibrary());
    expect(screen.getByTestId("add-or-import")).toHaveTextContent("“Add a book” makes lessons and cards from it. “Import to read” keeps it for reading only.");
    first.unmount();
    ingestionAvailable.mockResolvedValue(false);
    render(await SelfMasteryLibrary());
    expect(screen.queryByTestId("add-or-import")).toBeNull();
  });

  it("an empty library has no recap (and the recap is not even asked for)", async () => {
    getLibrary.mockResolvedValue([]);
    getDueSummary.mockResolvedValue({ ...summary, hasBooks: false });
    render(await SelfMasteryLibrary());
    expect(screen.queryByTestId("weekly-recap-card")).toBeNull();
    expect(getRecap).not.toHaveBeenCalled();
  });

  it("when the recap could not be worked out the page still opens and says so, with no numbers", async () => {
    getLibrary.mockResolvedValue([book({})]);
    getDueSummary.mockResolvedValue(summary);
    getRecap.mockResolvedValue(null);
    render(await SelfMasteryLibrary());
    expect(screen.getByTestId("weekly-recap-card")).toHaveTextContent("isn't available right now");
    expect(screen.getByRole("list", { name: "Books" })).toBeInTheDocument();
    expect(screen.getByTestId("weekly-recap-card").textContent).not.toMatch(/\d/);
  });
});

describe("continueReading (December 2026 redesign)", () => {
  const at = (id: string, pct: number | null, updatedAt: string, canRead = true) => book({ id, canRead, readProgress: { wordIndex: 10, pct, updatedAt } as LibraryBook["readProgress"] });
  it("picks the started, unfinished, readable book read most recently", () => {
    const books = [at("a", 40, "2026-12-01T00:00:00Z"), at("b", 20, "2026-12-10T00:00:00Z"), at("c", 100, "2026-12-12T00:00:00Z"), at("d", 50, "2026-12-13T00:00:00Z", false)];
    expect(continueReading(books)?.id).toBe("b");
  });
  it("is null when nothing is started", () => {
    expect(continueReading([book({ canRead: true, readProgress: null })])).toBeNull();
  });
});
