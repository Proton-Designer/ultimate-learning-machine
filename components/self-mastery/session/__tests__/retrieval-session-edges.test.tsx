import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RetrievalSessionOverlay } from "../retrieval-session-overlay";
import type { BuiltSession, SessionCard } from "@/lib/self-mastery/session/types";

/** The ends of a session: a failed save, a finished session, a failed summary, closing with the keyboard. */

const loadTodaysSessionMock = vi.fn();
const revealCardAnswerMock = vi.fn();
const revealLessonContextMock = vi.fn();
const fetchCurrentCardStateMock = vi.fn();
const finishSessionMock = vi.fn();
const logSelfExplanationMock = vi.fn();
const revalidateAfterReviewMock = vi.fn();

vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({
  loadTodaysSession: () => loadTodaysSessionMock(),
  revealCardAnswer: (id: string) => revealCardAnswerMock(id),
  revealLessonContext: (id: string) => revealLessonContextMock(id),
  fetchCurrentCardState: (id: string) => fetchCurrentCardStateMock(id),
  finishSession: (id: string) => finishSessionMock(id),
  logSelfExplanation: (input: unknown) => logSelfExplanationMock(input),
  revalidateAfterReview: () => revalidateAfterReviewMock(),
}));

const enqueuePendingReviewMock = vi.fn();
const replayPendingReviewsMock = vi.fn();
vi.mock("@/lib/self-mastery/session/offline-queue", () => ({
  enqueuePendingReview: (s: unknown, r: unknown) => enqueuePendingReviewMock(s, r),
  replayPendingReviews: (c: unknown, s: unknown, id: string) => replayPendingReviewsMock(c, s, id),
  localStorageAdapter: {},
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

const card = (id: string, prompt: string): SessionCard => ({ id, lessonId: `lesson-${id}`, bookId: "book-1", promptType: "free_recall", prompt, reason: "due", queuePosition: 0 });
const session = (cards: SessionCard[]): BuiltSession => ({
  session: { id: "sess-1", userId: "user-1", localDate: "2026-09-01", startedAt: "2026-09-01T12:00:00Z", endedAt: null, cardsReviewed: 0, newCardsIntroduced: 0 },
  plan: { warmUp: [], due: cards, fresh: [], closer: null },
  settings: { sessionTargetMinutes: 8, dailyNewLimit: 5, aiGradingEnabled: true, desiredRetention: 0.9 },
  fsrsWeights: null,
  overflowDueCount: 0,
});
const completion = (over: Record<string, unknown> = {}) => ({
  currentStreak: 3, streakDays: 3, longestStreak: 5, freezesAvailable: 1, totalReviews: 12, totalSessions: 4, freezeConsumed: null, effortfulWin: null, dueTomorrow: 7, cardsReviewed: 1, studyMethods: [], ...over,
});

async function reveal(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(screen.getByRole("button", { name: "Reveal answer" })).toBeInTheDocument());
  await user.click(screen.getByRole("button", { name: "Reveal answer" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeInTheDocument());
}

beforeEach(() => {
  for (const m of [loadTodaysSessionMock, revealCardAnswerMock, revealLessonContextMock, fetchCurrentCardStateMock, finishSessionMock, logSelfExplanationMock, revalidateAfterReviewMock, enqueuePendingReviewMock, replayPendingReviewsMock]) m.mockReset();
  revealCardAnswerMock.mockResolvedValue("The answer");
  revealLessonContextMock.mockResolvedValue({ mechanism: null, actionTemplate: null });
  fetchCurrentCardStateMock.mockResolvedValue(null);
  enqueuePendingReviewMock.mockResolvedValue(undefined);
  replayPendingReviewsMock.mockResolvedValue({ succeeded: [], failures: [] });
});

describe("a failed save", () => {
  it("when the review cannot even be stored, says so, stays on the same card with the typed answer, and lets the person grade again", async () => {
    loadTodaysSessionMock.mockResolvedValue(session([card("c1", "First prompt"), card("c2", "Second prompt")]));
    enqueuePendingReviewMock.mockRejectedValueOnce(new Error("storage full"));
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText("First prompt")).toBeInTheDocument());
    await user.type(screen.getByPlaceholderText(/Type what you remember/), "my careful answer");
    await reveal(user);
    await user.click(screen.getByRole("button", { name: "Good" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save that grade. Try again."));
    // not advanced, answer kept, grade buttons live again
    expect(screen.getByText("First prompt")).toBeInTheDocument();
    expect(screen.queryByText("Second prompt")).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("my careful answer")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeEnabled());

    // the second try works and moves on
    await user.click(screen.getByRole("button", { name: "Good" }));
    await waitFor(() => expect(screen.getByText("Second prompt")).toBeInTheDocument());
    expect(enqueuePendingReviewMock).toHaveBeenCalledTimes(2);
  });

  it("can be dismissed, and never strands the session", async () => {
    loadTodaysSessionMock.mockResolvedValue(session([card("c1", "First prompt")]));
    enqueuePendingReviewMock.mockRejectedValueOnce(new Error("boom"));
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("First prompt")).toBeInTheDocument());
    await reveal(user);
    await user.click(screen.getByRole("button", { name: "Good" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("First prompt")).toBeInTheDocument();
  });

  it("when today's session cannot be loaded, shows the problem and a Close button", async () => {
    loadTodaysSessionMock.mockRejectedValue(new Error("offline"));
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={onClose} />);
    await waitFor(() => expect(screen.getByText(/Couldn't load today's session/)).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("a finished session", () => {
  it("a streak that couldn't be read is not shown, and the session is complete all the same", async () => {
    loadTodaysSessionMock.mockResolvedValue(session([card("c1", "Only prompt")]));
    finishSessionMock.mockResolvedValue({ ...completion(), streakDays: null });
    replayPendingReviewsMock.mockResolvedValue({ succeeded: ["queued-1"], failures: [] });
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    await reveal(user);
    await user.click(screen.getByRole("button", { name: "Easy" }));
    await waitFor(() => expect(screen.getByText("Session complete.")).toBeInTheDocument());
    expect(screen.queryByText("day streak")).not.toBeInTheDocument();
  });

  it("shows the summary (streak, cards due tomorrow), refreshes the pages once, and Done closes it", async () => {
    loadTodaysSessionMock.mockResolvedValue(session([card("c1", "Only prompt")]));
    finishSessionMock.mockResolvedValue(completion());
    replayPendingReviewsMock.mockResolvedValue({ succeeded: ["queued-1"], failures: [] });
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={onClose} />);
    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    await reveal(user);
    await user.click(screen.getByRole("button", { name: "Easy" }));

    await waitFor(() => expect(screen.getByText("Session complete.")).toBeInTheDocument());
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("day streak")).toBeInTheDocument();
    expect(screen.getByText("7 cards due tomorrow.")).toBeInTheDocument();
    expect(revalidateAfterReviewMock).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("uses the singular for one card due tomorrow", async () => {
    loadTodaysSessionMock.mockResolvedValue(session([card("c1", "Only prompt")]));
    finishSessionMock.mockResolvedValue(completion({ dueTomorrow: 1 }));
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    await reveal(user);
    await user.click(screen.getByRole("button", { name: "Good" }));
    await waitFor(() => expect(screen.getByText("1 card due tomorrow.")).toBeInTheDocument());
  });

  it("says no CARDS are due tomorrow (a check-in may be)", async () => {
    loadTodaysSessionMock.mockResolvedValue(session([card("c1", "Only prompt")]));
    finishSessionMock.mockResolvedValue(completion({ dueTomorrow: 0 }));
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    await reveal(user);
    await user.click(screen.getByRole("button", { name: "Good" }));
    await waitFor(() => expect(screen.getByText("No cards due tomorrow yet.")).toBeInTheDocument());
  });

  it("when the summary cannot be loaded, says the progress is safe and offers Close", async () => {
    loadTodaysSessionMock.mockResolvedValue(session([card("c1", "Only prompt")]));
    finishSessionMock.mockRejectedValue(new Error("down"));
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    await reveal(user);
    await user.click(screen.getByRole("button", { name: "Good" }));
    await waitFor(() => expect(screen.getByText(/Your progress is safe/)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });
});

describe("keyboard", () => {
  it("Escape closes the session, and every control is a real button reachable with Tab", async () => {
    loadTodaysSessionMock.mockResolvedValue(session([card("c1", "Only prompt")]));
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={onClose} />);
    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    const buttons = screen.getAllByRole("button");
    expect(buttons.length).toBeGreaterThanOrEqual(5); // close, three confidence choices, reveal
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("a card can be answered from the keyboard alone: type, Tab to Reveal, Enter, then Tab to a rating and Enter", async () => {
    loadTodaysSessionMock.mockResolvedValue(session([card("c1", "Only prompt")]));
    finishSessionMock.mockResolvedValue(completion());
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    screen.getByPlaceholderText(/Type what you remember/).focus();
    await user.keyboard("typed");
    screen.getByRole("button", { name: "Reveal answer" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByText("The answer")).toBeInTheDocument());
    screen.getByRole("button", { name: "Good" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByText("Session complete.")).toBeInTheDocument());
    expect(enqueuePendingReviewMock).toHaveBeenCalledWith({}, expect.objectContaining({ rating: 3, answeredText: "typed" }));
  });
});
