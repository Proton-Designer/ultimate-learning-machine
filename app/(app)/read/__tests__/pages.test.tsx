import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// The reading pages: the person comes from the session, the book in the address is only a request, and a book that cannot be
// opened (not theirs, hidden, not an id) is "not found". Only plain values reach the client component.
const requirePageUser = vi.fn();
const requireUser = vi.fn();
const bootstrap = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requirePageUser: () => requirePageUser(), requireUser: () => requireUser() }));
vi.mock("@/lib/reader/server/core", () => ({ getReaderBootstrapCore: (...a: unknown[]) => bootstrap(...a) }));
const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
vi.mock("next/navigation", () => ({ notFound: () => notFound() }));
const loaderProps: Record<string, unknown>[] = [];
vi.mock("@/components/reader/reader-loader", () => ({ ReaderLoader: (p: Record<string, unknown>) => (loaderProps.push(p), <div data-testid="loader" />) }));
vi.mock("@/components/reader/speed-test", () => ({ SpeedTest: () => <div data-testid="speed-test" /> }));

const BOOK = "11111111-1111-4111-8111-111111111111";
const supabase = { from: () => ({}) };
const ok = (over: object = {}) => ({
  ok: true,
  bootstrap: {
    book: { id: BOOK, title: "Deep Work", author: null, readerStatus: "ready", wordCount: 100, docVersion: 1 },
    docUrl: "https://signed/doc",
    position: { wordIndex: 40, wpm: 300, clientUpdatedAt: "2026-12-02T10:00:00.000Z" },
    settings: { wpm: 300 },
    highlights: [],
    ...over,
  },
});

const { default: ReaderPage } = await import("../[bookId]/page");
const { default: SpeedTestPage } = await import("../speed-test/page");
const page = (bookId: string, searchParams: Record<string, string | string[]> = {}) => ReaderPage({ params: Promise.resolve({ bookId }), searchParams: Promise.resolve(searchParams) });

describe("the reader page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loaderProps.length = 0;
    requirePageUser.mockResolvedValue({ id: "u1" });
    requireUser.mockResolvedValue({ supabase, userId: "u1" });
    bootstrap.mockResolvedValue(ok());
  });

  it("checks the session before anything else, and a signed-out visitor reaches nothing", async () => {
    requirePageUser.mockRejectedValue(new Error("NEXT_REDIRECT /login"));
    await expect(page(BOOK)).rejects.toThrow("NEXT_REDIRECT /login");
    expect(requireUser).not.toHaveBeenCalled();
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it("opens the book for the person in the session: the id passed on is the session's, never one from the address or the query", async () => {
    render(await page(BOOK, { userId: "someone-else", at: "40" }));
    expect(bootstrap).toHaveBeenCalledWith(supabase, "u1", BOOK);
    expect(screen.getByTestId("loader")).toBeInTheDocument();
    expect(loaderProps[0]).toMatchObject({ bookId: BOOK, backHref: "/library", title: "Deep Work", startAt: 40, position: { wordIndex: 40, clientUpdatedAt: "2026-12-02T10:00:00.000Z" } });
    expect(JSON.stringify(loaderProps[0])).not.toContain("u1"); // nothing about the person goes to the browser
  });

  it("an address that is not a book id is 'not found' before the database is asked", async () => {
    for (const bad of ["not-a-uuid", "../../etc/passwd", "sample", "11111111-1111-4111-8111-11111111111"]) {
      await expect(page(bad)).rejects.toThrow("NEXT_NOT_FOUND");
    }
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it("a book that cannot be opened (someone else's, hidden, missing) is 'not found'", async () => {
    bootstrap.mockResolvedValue({ ok: false, message: "That book wasn't found." });
    await expect(page(BOOK)).rejects.toThrow("NEXT_NOT_FOUND");
    expect(loaderProps).toEqual([]);
  });

  it("a find phrase and a start word from the address are cleaned before they reach the page", async () => {
    render(await page(BOOK, { at: "-5", find: "x".repeat(500) }));
    expect(loaderProps[0].startAt).toBeNull();
    expect(String(loaderProps[0].find ?? "").length).toBe(200); // capped (a pasted blob is not a search key)
  });
});

describe("the speed test page", () => {
  it("checks the session first, then shows the test", async () => {
    requirePageUser.mockRejectedValueOnce(new Error("NEXT_REDIRECT /login"));
    await expect(SpeedTestPage()).rejects.toThrow("NEXT_REDIRECT /login");
    requirePageUser.mockResolvedValue({ id: "u1" });
    render(await SpeedTestPage());
    expect(screen.getByTestId("speed-test")).toBeInTheDocument();
  });
});
