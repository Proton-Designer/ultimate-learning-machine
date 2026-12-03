import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SessionEntryCard } from "../session-entry-card";

const loadTodaysSessionMock = vi.fn(async () => new Promise(() => {})); // never resolves -- just proving it opens

vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({
  loadTodaysSession: () => loadTodaysSessionMock(),
}));

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushMock }) }));

type Summary = {
  dueCount: number;
  newCount: number;
  sessionDueCount: number;
  sessionNewCount: number;
  newAllowanceSpent: boolean;
  estimatedMinutes: number;
  hasBooks: boolean;
};
// dueCount/newCount are the whole library; sessionDueCount/sessionNewCount are what the session will actually take.
// Unless a test says otherwise the session takes everything, so the old copy cases below still read as they did.
function due(overrides: Partial<Summary>): Summary {
  const base = { dueCount: 0, newCount: 0, newAllowanceSpent: false, estimatedMinutes: 0, hasBooks: true, ...overrides };
  return { sessionDueCount: base.dueCount, sessionNewCount: base.newCount, ...base };
}

describe("SessionEntryCard", () => {
  beforeEach(() => {
    loadTodaysSessionMock.mockClear();
    pushMock.mockClear();
  });

  it("renders nothing when dueSummary is null (unauthenticated/render-path degrade)", () => {
    const { container } = render(<SessionEntryCard dueSummary={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the due count and estimated minutes", () => {
    render(<SessionEntryCard dueSummary={due({ dueCount: 12, estimatedMinutes: 7 })} />);
    expect(screen.getByText("12 cards due, ~7 min")).toBeInTheDocument();
  });

  it("singularizes 'card' for exactly one due", () => {
    render(<SessionEntryCard dueSummary={due({ dueCount: 1, estimatedMinutes: 2 })} />);
    expect(screen.getByText("1 card due, ~2 min")).toBeInTheDocument();
  });

  it("shows the caught-up copy when nothing is due and nothing is new, and offers NO button (it could only open an empty session)", () => {
    render(<SessionEntryCard dueSummary={due({})} />);
    expect(screen.getByText("No cards due today")).toBeInTheDocument();
    expect(screen.queryByText("Review anyway")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows 'ready to start' copy for a fresh deck with nothing due yet -- day one must not read as broken", () => {
    render(<SessionEntryCard dueSummary={due({ newCount: 12, estimatedMinutes: 8 })} />);
    expect(screen.getByText("12 new cards today, ~8 min")).toBeInTheDocument();
    expect(screen.getByText("Start")).toBeInTheDocument();
    expect(screen.queryByText(/No cards due/)).not.toBeInTheDocument();
  });

  it("says both when a session has due and new cards: '12 due + 5 new'", () => {
    render(<SessionEntryCard dueSummary={due({ dueCount: 12, newCount: 5, estimatedMinutes: 6 })} />);
    expect(screen.getByText("12 due + 5 new, ~6 min")).toBeInTheDocument();
  });

  it("describes what the session takes, not the whole library (222 new cards, 5 allowed)", () => {
    render(<SessionEntryCard dueSummary={due({ newCount: 222, sessionNewCount: 5, estimatedMinutes: 2 })} />);
    expect(screen.getByText("5 new cards today, ~2 min")).toBeInTheDocument();
    expect(screen.getByText("ULM · 217 more waiting")).toBeInTheDocument();
    expect(screen.queryByText(/222/)).not.toBeInTheDocument();
  });

  it("allowance spent, nothing due: 'Cards done for today' with the new cards still waiting - not 'No cards due today'", () => {
    render(<SessionEntryCard dueSummary={due({ newCount: 217, sessionNewCount: 0, newAllowanceSpent: true })} />);
    expect(screen.getByText("Cards done for today")).toBeInTheDocument();
    expect(screen.getByText("ULM · 217 new waiting")).toBeInTheDocument();
    expect(screen.queryByText("No cards due today")).not.toBeInTheDocument();
    // No button that opens an empty session; the way forward is the setting, and the card says so.
    expect(screen.queryByText("Review anyway")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New cards per day" })).toHaveAttribute("href", "/settings");
    expect(screen.getByTestId("new-cards-over-limit")).toHaveTextContent(/217 new cards are waiting/);
    expect(screen.getByTestId("new-cards-over-limit")).toHaveTextContent(/limit/);
  });

  it("allowance spent but cards are due: the due copy wins and the leftover new cards are 'more waiting'", () => {
    render(<SessionEntryCard dueSummary={due({ dueCount: 4, newCount: 217, sessionNewCount: 0, newAllowanceSpent: true, estimatedMinutes: 2 })} />);
    expect(screen.getByText("4 cards due, ~2 min")).toBeInTheDocument();
    expect(screen.getByText("ULM · 217 more waiting")).toBeInTheDocument();
  });

  it("counts a due backlog the session can't fit as waiting too", () => {
    render(<SessionEntryCard dueSummary={due({ dueCount: 100, sessionDueCount: 24, newCount: 10, sessionNewCount: 0, estimatedMinutes: 8 })} />);
    expect(screen.getByText("24 cards due, ~8 min")).toBeInTheDocument();
    expect(screen.getByText("ULM · 86 more waiting")).toBeInTheDocument();
  });

  it("no 'more waiting' note when the session takes everything, and singular 'new card'", () => {
    render(<SessionEntryCard dueSummary={due({ newCount: 1, estimatedMinutes: 1 })} />);
    expect(screen.getByText("1 new card today, ~1 min")).toBeInTheDocument();
    expect(screen.getByText("ULM")).toBeInTheDocument();
  });

  it("new cards waiting but the limit allows none and nothing is due: not 'ready to start'", () => {
    render(<SessionEntryCard dueSummary={due({ newCount: 30, sessionNewCount: 0 })} />);
    expect(screen.getByText("No cards due today")).toBeInTheDocument();
    expect(screen.getByText("ULM · 30 more waiting")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New cards per day" })).toHaveAttribute("href", "/settings");
    expect(screen.getByTestId("new-cards-over-limit")).toHaveTextContent(/30 new cards are waiting/);
  });

  it("singular: '1 new card is waiting'", () => {
    render(<SessionEntryCard dueSummary={due({ newCount: 1, sessionNewCount: 0, newAllowanceSpent: true })} />);
    expect(screen.getByTestId("new-cards-over-limit")).toHaveTextContent(/1 new card is waiting/);
  });

  it("a real session still has its button, and no 'over the limit' line", () => {
    render(<SessionEntryCard dueSummary={due({ dueCount: 3, newCount: 40, sessionNewCount: 0, newAllowanceSpent: true, estimatedMinutes: 2 })} />);
    expect(screen.getByRole("button", { name: /cards due/ })).toBeInTheDocument();
    expect(screen.queryByTestId("new-cards-over-limit")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "New cards per day" })).not.toBeInTheDocument();
  });

  it("nothing waiting at all: no settings link either (there is nothing to raise the limit for)", () => {
    render(<SessionEntryCard dueSummary={due({})} />);
    expect(screen.queryByTestId("new-cards-over-limit")).not.toBeInTheDocument();
  });

  it("tapping the card opens the session overlay (loadTodaysSession fires, not blocked)", async () => {
    const user = userEvent.setup();
    render(<SessionEntryCard dueSummary={due({ dueCount: 3, estimatedMinutes: 5 })} />);

    await user.click(screen.getByRole("button", { name: /cards due/ }));

    expect(loadTodaysSessionMock).toHaveBeenCalled();
  });

  // An account with no books sees no entry card at all (the library page shows its own empty state). Zero books is
  // never a failure signal either: no "starter deck didn't load" / "Retry" copy.
  describe("empty library (zero books)", () => {
    it("renders nothing: no 'add a book' banner, no failure copy, no 'nothing due' card", () => {
      const { container } = render(<SessionEntryCard dueSummary={due({ hasBooks: false })} />);
      expect(container).toBeEmptyDOMElement();
      expect(screen.queryByText("Add a book to get started")).not.toBeInTheDocument();
      expect(screen.queryByText("Add book")).not.toBeInTheDocument();
      expect(screen.queryByText(/starter deck/i)).not.toBeInTheDocument();
      expect(screen.queryByText("Retry")).not.toBeInTheDocument();
      expect(screen.queryByText("No cards due today")).not.toBeInTheDocument();
    });

    it("positive control: the same component with a book DOES render its card", () => {
      render(<SessionEntryCard dueSummary={due({ hasBooks: true, newCount: 3, estimatedMinutes: 4 })} />);
      expect(screen.getByRole("button", { name: /3 new cards/ })).toBeInTheDocument();
    });
  });
  it("15e P5 (found in the browser): grading the last card flips the card to 'no session' while the overlay is open; the overlay stays mounted (its end screen must not vanish)", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<SessionEntryCard dueSummary={due({ dueCount: 0, newCount: 3, estimatedMinutes: 1 })} />);
    await user.click(screen.getByRole("button"));
    expect(await screen.findByRole("dialog", { name: "Retrieval session" })).toBeInTheDocument();
    expect(loadTodaysSessionMock).toHaveBeenCalledTimes(1);
    // the counts refresh: nothing left for a session, 12 new cards over the limit
    rerender(<SessionEntryCard dueSummary={due({ dueCount: 0, newCount: 12, sessionNewCount: 0, newAllowanceSpent: true })} />);
    expect(screen.getByRole("dialog", { name: "Retrieval session" })).toBeInTheDocument();
    expect(screen.getByTestId("new-cards-over-limit")).toBeInTheDocument();
    expect(loadTodaysSessionMock).toHaveBeenCalledTimes(1); // the same overlay, not a new one that starts over
  });
});
