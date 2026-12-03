import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { askWords, CORE_FIRST_WORDS, FAILED_WORDS, LIST_WORDS, NO_ANSWER, NOT_RANKED_WORDS, NOT_SET_UP_WORDS, RankingPanel } from "../ranking-panel";
import type { RankingView } from "@/lib/self-mastery/ranking/for-book";

const rankBookIdeas = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/ranking-actions", () => ({ rankBookIdeas: (...a: unknown[]) => rankBookIdeas(...a) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

let online = true;
beforeEach(() => {
  vi.clearAllMocks();
  online = true;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
});
const ok = (over: Partial<Extract<RankingView, { status: "ok" }>> = {}): RankingView => ({ status: "ok", rankedOn: null, unranked: 0, lowered: 0, ranked: 0, ideas: 12, hasKey: true, ...over });
const panel = (view: RankingView, listOrder = false) => render(<RankingPanel bookId="b1" view={view} listOrder={listOrder} />);
const press = async (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

describe("the ranking on a book page", () => {
  it("a failed read and a missing database file are said, each in its own words, with no button", () => {
    const first = panel({ status: "failed" });
    expect(screen.getByText(FAILED_WORDS)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(NOT_RANKED_WORDS)).toBeNull();
    first.unmount();
    panel({ status: "not_set_up" });
    expect(screen.getByText(NOT_SET_UP_WORDS)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("not ranked: says so, and what one press sends and costs, with the limit on core", () => {
    panel(ok());
    expect(screen.getByText(NOT_RANKED_WORDS)).toBeInTheDocument();
    expect(screen.getByText(askWords(12))).toBeInTheDocument();
    expect(askWords(12)).toContain("1 request with your own key, counted against your monthly spending limit");
    expect(askWords(12)).toContain("At most 3 can be core (a fifth, rounded up); if it names more, the ones it lists last are marked useful.");
    expect(askWords(1)).toContain("sorts the 1 idea into");
    expect(screen.queryByRole("link", { name: /order|first/ })).toBeNull();
    expect(rankBookIdeas).not.toHaveBeenCalled();
  });

  it("ranked: the date, that it can be wrong, what was lowered and what was added since, and the choice of order", () => {
    const first = panel(ok({ rankedOn: "3 December 2026", lowered: 2, unranked: 1 }));
    expect(screen.getByText(/Ranked by your AI on 3 December 2026. It can be wrong./)).toHaveTextContent("Your AI called 2 more ideas core than the limit allows: they are marked useful instead. 1 idea was added after the ranking and isn't ranked.");
    expect(screen.getByText(CORE_FIRST_WORDS)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Show list order" })).toHaveAttribute("href", "/library/b1?order=list");
    expect(screen.getByRole("button", { name: "Rank again" })).toBeEnabled();
    expect(screen.getByText(/A new ranking replaces this one./)).toBeInTheDocument();
    first.unmount();
    panel(ok({ rankedOn: "3 December 2026", lowered: 1, unranked: 3 }), true);
    expect(screen.getByText(LIST_WORDS)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Show core ideas first" })).toHaveAttribute("href", "/library/b1");
    expect(screen.getByText(/1 more idea core than the limit allows: it is marked useful instead. 3 ideas were added after the ranking and aren't ranked./)).toBeInTheDocument();
  });

  it("without a key there is no button; with too many ideas neither, and why", () => {
    const first = panel(ok({ hasKey: false }));
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/Ranking needs your own AI key/)).toBeInTheDocument();
    first.unmount();
    panel(ok({ ideas: 101 }));
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("This book has 101 ideas; one request ranks at most 100, so it can't be ranked.")).toBeInTheDocument();
  });

  it("one press, one request; the button waits; the result is said", async () => {
    let finish!: (v: unknown) => void;
    rankBookIdeas.mockReturnValue(new Promise((r) => (finish = r)));
    panel(ok());
    await press("Rank this book's ideas");
    expect(screen.getByRole("button", { name: "Asking your AI…" })).toBeDisabled();
    await press("Asking your AI…");
    expect(rankBookIdeas).toHaveBeenCalledTimes(1);
    expect(rankBookIdeas).toHaveBeenCalledWith("b1");
    await act(async () => finish({ status: "saved", ideas: 12, lowered: 0 }));
    expect(screen.getByTestId("ranking-result")).toHaveTextContent("Ranked 12 ideas.");
  });

  it("a refusal is said in the server's words; a lost answer as unknown", async () => {
    rankBookIdeas.mockResolvedValueOnce({ status: "failed", message: "Nothing was saved, says the server." }).mockRejectedValueOnce(new Error("Failed to fetch"));
    panel(ok());
    await press("Rank this book's ideas");
    expect(screen.getByTestId("ranking-result")).toHaveTextContent("Nothing was saved, says the server.");
    await press("Rank this book's ideas");
    expect(screen.getByRole("alert")).toHaveTextContent(NO_ANSWER);
  });

  it("offline: nothing can be asked, with words", () => {
    online = false;
    panel(ok());
    expect(screen.getByRole("button", { name: "Rank this book's ideas" })).toBeDisabled();
    expect(screen.getByText("You are offline. Ranking needs a connection.")).toBeInTheDocument();
  });
});
