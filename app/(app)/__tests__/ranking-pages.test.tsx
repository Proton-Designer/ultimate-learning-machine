import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const loadAllRankings = vi.fn();
const buildFeed = vi.fn();
const NONE = { books: new Set(), tiers: new Map() };
vi.mock("@/lib/supabase/auth", () => ({ requirePageUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => "client" }));
vi.mock("@/lib/self-mastery/ranking/store", () => ({ loadAllRankings: (...a: unknown[]) => loadAllRankings(...a), NO_RANKINGS: NONE }));
vi.mock("@/lib/self-mastery/feed/build-feed", () => ({ buildFeed: (...a: unknown[]) => buildFeed(...a) }));
vi.mock("@/components/feed/feed-screen", () => ({ FeedScreen: ({ rankingsFailed }: { rankingsFailed: boolean }) => <div data-testid="feed" data-failed={String(rankingsFailed)} /> }));
vi.mock("@/components/self-mastery/book-detail-view", () => ({ BookDetailView: ({ listOrder }: { listOrder: boolean }) => <div data-testid="book" data-list={String(listOrder)} /> }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));

const { default: FeedPage } = await import("../feed/page");
const { default: BookPage } = await import("../library/[bookId]/page");
const BOOK = "0b1e8f6e-0000-4000-8000-000000000000";

beforeEach(() => {
  vi.clearAllMocks();
  loadAllRankings.mockResolvedValue({ books: new Set(["b"]), tiers: new Map([["l", "core"]]) });
  buildFeed.mockResolvedValue([]);
});

describe("the feed page and the AI rankings", () => {
  it("builds the feed with the person's own rankings", async () => {
    render(await FeedPage());
    expect(loadAllRankings).toHaveBeenCalledWith("client", "u1");
    expect(buildFeed.mock.calls[0]![2].tiers.get("l")).toBe("core");
    expect(screen.getByTestId("feed")).toHaveAttribute("data-failed", "false");
  });

  it("rankings that can't be read: the feed is still built, without them, and says so", async () => {
    loadAllRankings.mockRejectedValue(new Error("down"));
    render(await FeedPage());
    expect(buildFeed).toHaveBeenCalledWith("client", "u1", NONE);
    expect(screen.getByTestId("feed")).toHaveAttribute("data-failed", "true");
  });
});

describe("the book page's order", () => {
  it.each([
    [{ order: "list" }, "true"],
    [{}, "false"],
    [{ order: "anything" }, "false"],
  ])("%o asks for list order: %s", async (query, list) => {
    render(await BookPage({ params: Promise.resolve({ bookId: BOOK }), searchParams: Promise.resolve(query) }));
    expect(screen.getByTestId("book")).toHaveAttribute("data-list", list);
  });
});
