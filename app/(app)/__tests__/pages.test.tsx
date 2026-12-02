import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const requirePageUser = vi.fn();
const getDueSummary = vi.fn();
const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
const redirect = vi.fn((to: string) => {
  throw new Error(`NEXT_REDIRECT:${to}`);
});
vi.mock("@/lib/supabase/auth", () => ({ requirePageUser: () => requirePageUser(), getAuthedUser: vi.fn(), getProfile: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: () => notFound(), redirect: (to: string) => redirect(to), useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/review" }));
vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({ getDueSummary: () => getDueSummary() }));
vi.mock("@/components/self-mastery/session/retrieval-session-overlay", () => ({ RetrievalSessionOverlay: () => null }));
vi.mock("@/components/self-mastery/self-mastery-library", () => ({ SelfMasteryLibrary: () => <p>LIBRARY</p> }));
vi.mock("@/components/self-mastery/book-detail-view", () => ({ BookDetailView: ({ bookId, libraryHref }: { bookId: string; libraryHref: string }) => <p>BOOK {bookId} {libraryHref}</p> }));

const BOOK = "0b1e8f6e-0000-4000-8000-000000000000";
const summary = { dueCount: 3, newCount: 0, sessionDueCount: 3, sessionNewCount: 0, newAllowanceSpent: false, estimatedMinutes: 2, hasBooks: true };

beforeEach(() => {
  for (const m of [requirePageUser, getDueSummary, notFound, redirect]) m.mockClear();
  requirePageUser.mockResolvedValue({ id: "u1", email: "reader@example.com" });
});

describe("every private page checks the session first and acts on the result", () => {
  it("a signed-out visitor never gets a page: each one rejects from requirePageUser", async () => {
    requirePageUser.mockRejectedValue(new Error("NEXT_REDIRECT:/login"));
    const { default: Library } = await import("../library/page");
    const { default: Book } = await import("../library/[bookId]/page");
    const { default: Review } = await import("../review/page");
    const { default: Settings } = await import("../settings/page");
    const { default: Home } = await import("../home/page");
    await expect(Library()).rejects.toThrow("/login");
    await expect(Book({ params: Promise.resolve({ bookId: BOOK }) })).rejects.toThrow("/login");
    await expect(Review()).rejects.toThrow("/login");
    await expect(Settings()).rejects.toThrow("/login");
    await expect(Home()).rejects.toThrow("/login");
    expect(getDueSummary).not.toHaveBeenCalled();
  });
});

describe("pages", () => {
  it("home goes straight to the library", async () => {
    const { default: Home } = await import("../home/page");
    await expect(Home()).rejects.toThrow("NEXT_REDIRECT:/library");
  });

  it("the library page renders the library", async () => {
    const { default: Library } = await import("../library/page");
    render(await Library());
    expect(screen.getByText("LIBRARY")).toBeInTheDocument();
  });

  it("a book page opens a uuid and 404s anything else, before touching the database", async () => {
    const { default: Book } = await import("../library/[bookId]/page");
    render(await Book({ params: Promise.resolve({ bookId: BOOK }) }));
    expect(screen.getByText(`BOOK ${BOOK} /library`)).toBeInTheDocument();
    await expect(Book({ params: Promise.resolve({ bookId: "not-a-uuid" }) })).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(Book({ params: Promise.resolve({ bookId: `${BOOK}' or 1=1` }) })).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("review shows the start card when there are books", async () => {
    getDueSummary.mockResolvedValue(summary);
    const { default: Review } = await import("../review/page");
    render(await Review());
    expect(screen.getByRole("heading", { level: 1, name: "Review" })).toBeInTheDocument();
    expect(screen.getByText("3 cards due, ~2 min")).toBeInTheDocument();
    expect(screen.queryByTestId("review-empty")).not.toBeInTheDocument();
  });

  it("review with an empty library says there is nothing to review and points to the library", async () => {
    getDueSummary.mockResolvedValue({ ...summary, hasBooks: false, dueCount: 0, sessionDueCount: 0 });
    const { default: Review } = await import("../review/page");
    render(await Review());
    expect(screen.getByTestId("review-empty")).toHaveTextContent("Nothing to review yet");
    expect(screen.getByRole("link", { name: "Go to your library" })).toHaveAttribute("href", "/library");
  });

  it("review also copes with no summary at all", async () => {
    getDueSummary.mockResolvedValue(null);
    const { default: Review } = await import("../review/page");
    render(await Review());
    expect(screen.getByTestId("review-empty")).toBeInTheDocument();
  });

  it("settings is a plain page that shows whose account it is", async () => {
    const { default: Settings } = await import("../settings/page");
    render(await Settings());
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(screen.getByText("reader@example.com")).toBeInTheDocument();
  });
});
