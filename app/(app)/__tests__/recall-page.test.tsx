import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FAILED_WORDS } from "@/components/self-mastery/recall-view";

const loadRecallBook = vi.fn();
const loadRecall = vi.fn();
const getProfile = vi.fn();
const hasKey = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requirePageUser: async () => ({ id: "u1" }), getProfile: () => getProfile() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => "the-client" }));
vi.mock("@/lib/ai/gateway", () => ({ hasUsableIngestionKey: (...a: unknown[]) => hasKey(...a) }));
vi.mock("@/lib/self-mastery/recall/store", () => ({ PAST_SHOWN: 50, loadRecallBook: (...a: unknown[]) => loadRecallBook(...a), loadRecall: (...a: unknown[]) => loadRecall(...a) }));
vi.mock("@/components/shell/page-header", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("@/components/self-mastery/recall-writer", () => ({ RecallWriter: (p: { userId: string; bookId: string }) => <div data-testid="writer">{`${p.userId} ${p.bookId}`}</div> }));
vi.mock("@/components/self-mastery/recall-compare", () => ({ RecallCompare: (p: { hasKey: boolean; recall: { id: string } }) => <div data-testid="compare">{`${p.recall.id} ${p.hasKey}`}</div> }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const B = "11111111-1111-4111-8111-111111111111";
const R = "22222222-2222-4222-8222-222222222222";
const page = async (r?: string | string[], bookId = B) =>
  (await import("../library/[bookId]/recall/page")).default({ params: Promise.resolve({ bookId }), searchParams: Promise.resolve(r === undefined ? {} : { r }) });
const open = async (r?: string) => render(await page(r));
const book = { bookId: B, bookTitle: "Deep Work", available: true, ideas: 3, past: [] };

beforeEach(() => {
  loadRecallBook.mockReset().mockResolvedValue(book);
  loadRecall.mockReset().mockResolvedValue({ id: R });
  getProfile.mockReset().mockResolvedValue({ timezone: "UTC" });
  hasKey.mockReset().mockResolvedValue({ usable: true });
});

describe("the free recall page", () => {
  it("before Done: the box, and the book's ideas are not even read; no key check, no AI", async () => {
    await open();
    expect(loadRecallBook).toHaveBeenCalledExactlyOnceWith("the-client", "u1", B);
    expect(loadRecall).not.toHaveBeenCalled();
    expect(hasKey).not.toHaveBeenCalled();
    expect(screen.getByTestId("writer")).toHaveTextContent(`u1 ${B}`);
    expect(screen.queryByTestId("compare")).toBeNull();
  });

  it("a saved recall: compared, with the AI button only for a usable key", async () => {
    await open(R);
    expect(loadRecall).toHaveBeenCalledExactlyOnceWith("the-client", "u1", B, R);
    expect(screen.getByTestId("compare")).toHaveTextContent(`${R} true`);
    expect(screen.queryByTestId("writer")).toBeNull();
  });

  it.each([
    ["no usable key", () => hasKey.mockResolvedValue({ usable: false })],
    ["a failed key check", () => hasKey.mockRejectedValue(new Error("x"))],
  ])("%s only hides the AI button", async (_n, arrange) => {
    arrange();
    await open(R);
    expect(screen.getByTestId("compare")).toHaveTextContent(`${R} false`);
  });

  it.each([
    ["the book", () => loadRecallBook.mockRejectedValue(new Error("x"))],
    ["the recall", () => loadRecall.mockRejectedValue(new Error("x"))],
    ["the time zone", () => getProfile.mockRejectedValue(new Error("x"))],
  ])("a failed read of %s is said as a failure, with no box and no 'none'", async (_n, fail) => {
    fail();
    await open(R);
    expect(screen.getByRole("alert")).toHaveTextContent(FAILED_WORDS);
    expect(screen.queryByTestId("writer")).toBeNull();
    expect(screen.queryByTestId("recall-none")).toBeNull();
  });

  it("not found: another's or unfinished book, an unknown recall, ids that are not ids", async () => {
    loadRecallBook.mockResolvedValueOnce(null);
    await expect(page()).rejects.toThrow("NOT_FOUND");
    loadRecall.mockResolvedValueOnce(null);
    await expect(page(R)).rejects.toThrow("NOT_FOUND");
    await expect(page("1")).rejects.toThrow("NOT_FOUND");
    await expect(page([R, R])).rejects.toThrow("NOT_FOUND");
    await expect(page(undefined, "nope")).rejects.toThrow("NOT_FOUND");
  });

  it("without the database file the page says so, whatever the address asks for", async () => {
    loadRecallBook.mockResolvedValue({ ...book, available: false, ideas: 0 });
    await open(R);
    expect(screen.getByText("Free recall isn't set up on this server yet.")).toBeInTheDocument();
    expect(loadRecall).not.toHaveBeenCalled();
  });
});
