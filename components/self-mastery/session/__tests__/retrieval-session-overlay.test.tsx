import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RetrievalSessionOverlay } from "../retrieval-session-overlay";
import { FakeRecognizer, heard } from "@/components/shared/__tests__/fake-recognizer";
import type { BuiltSession, SessionCard } from "@/lib/self-mastery/session/types";

const loadTodaysSessionMock = vi.fn();
const revealCardAnswerMock = vi.fn();
const revealLessonContextMock = vi.fn();
const fetchCurrentCardStateMock = vi.fn();
const finishSessionMock = vi.fn();
const logSelfExplanationMock = vi.fn();
const revalidateAfterReviewMock = vi.fn();

vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({
  loadTodaysSession: () => loadTodaysSessionMock(),
  revealCardAnswer: (cardId: string) => revealCardAnswerMock(cardId),
  revealLessonContext: (lessonId: string) => revealLessonContextMock(lessonId),
  fetchCurrentCardState: (cardId: string) => fetchCurrentCardStateMock(cardId),
  finishSession: (sessionId: string) => finishSessionMock(sessionId),
  logSelfExplanation: (input: unknown) => logSelfExplanationMock(input),
  revalidateAfterReview: () => revalidateAfterReviewMock(),
}));

const getAnswerFeedbackMock = vi.fn(async (_cardId: string, _userAnswer: string): Promise<{ feedback: string; suggestedRating: 1 | 2 | 3 | 4 | null } | { queued: true } | null> => null);
const getCardFeedbackStateMock = vi.fn(async (_cardId: string): Promise<import("@/lib/self-mastery/feedback-notes").FeedbackState> => ({ notes: [], pending: false }));
const markCardFeedbackSeenMock = vi.fn(async (_ids: string[]) => {});
vi.mock("@/app/(app)/personal/answer-feedback-actions", () => ({
  getAnswerFeedback: (cardId: string, userAnswer: string) => getAnswerFeedbackMock(cardId, userAnswer),
  getCardFeedbackState: (cardId: string) => getCardFeedbackStateMock(cardId),
  markCardFeedbackSeen: (ids: string[]) => markCardFeedbackSeenMock(ids),
}));

const enqueuePendingReviewMock = vi.fn(async (_storage: unknown, _review: unknown) => undefined);
const replayPendingReviewsMock = vi.fn(async (_client: unknown, _storage: unknown, _sessionId: string) => ({
  succeeded: ["queued-1"],
  failures: [] as { id: string; cardId: string; error: string; classification: string }[],
}));

vi.mock("@/lib/self-mastery/session/offline-queue", () => ({
  enqueuePendingReview: (storage: unknown, review: unknown) => enqueuePendingReviewMock(storage, review),
  replayPendingReviews: (client: unknown, storage: unknown, sessionId: string) =>
    replayPendingReviewsMock(client, storage, sessionId),
  localStorageAdapter: {},
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({}),
}));

function card(id: string, prompt: string, reason: SessionCard["reason"] = "due", queuePosition = 0): SessionCard {
  return { id, lessonId: `lesson-${id}`, bookId: "book-1", promptType: "free_recall", prompt, reason, queuePosition };
}

function builtSession(cards: SessionCard[]): BuiltSession {
  return {
    session: { id: "sess-1", userId: "user-1", localDate: "2026-09-01", startedAt: "2026-09-01T12:00:00Z", endedAt: null, cardsReviewed: 0, newCardsIntroduced: 0 },
    plan: { warmUp: [], due: cards, fresh: [], closer: null },
    settings: { sessionTargetMinutes: 8, dailyNewLimit: 5, aiGradingEnabled: true, desiredRetention: 0.9 },
    fsrsWeights: null,
    overflowDueCount: 0,
  };
}

describe("RetrievalSessionOverlay", () => {
  beforeEach(() => {
    loadTodaysSessionMock.mockReset();
    revealCardAnswerMock.mockReset();
    revealLessonContextMock.mockReset();
    revealLessonContextMock.mockResolvedValue({ mechanism: null, actionTemplate: null }); // the common case: not every lesson has both fields
    fetchCurrentCardStateMock.mockReset();
    finishSessionMock.mockReset();
    logSelfExplanationMock.mockReset();
    revalidateAfterReviewMock.mockReset();
    enqueuePendingReviewMock.mockClear();
    replayPendingReviewsMock.mockReset();
    getAnswerFeedbackMock.mockReset();
    getAnswerFeedbackMock.mockResolvedValue(null); // the default for most people: no key
    getCardFeedbackStateMock.mockReset();
    getCardFeedbackStateMock.mockResolvedValue({ notes: [], pending: false });
    markCardFeedbackSeenMock.mockReset();
    fetchCurrentCardStateMock.mockResolvedValue(null);
    replayPendingReviewsMock.mockResolvedValue({ succeeded: ["queued-1"], failures: [] });
  });

  it("renders nothing when closed, without loading a session", () => {
    render(<RetrievalSessionOverlay open={false} onClose={vi.fn()} />);
    expect(loadTodaysSessionMock).not.toHaveBeenCalled();
  });

  it("shows the empty ('no cards due today') success state for a plan with no cards at all", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([]));
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText("No cards due today.")).toBeInTheDocument());
    expect(screen.getByText("You're caught up on cards.")).toBeInTheDocument();
  });

  it("shows an error state and never crashes when loading fails", async () => {
    loadTodaysSessionMock.mockRejectedValue(new Error("network"));
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText(/Couldn.t load today.s session/)).toBeInTheDocument());
  });

  it("a very long unbroken word in a question or its answer wraps on a phone", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Photosynthesisandotherextraordinarilylongunbrokenwords?")]));
    revealCardAnswerMock.mockResolvedValue("Photosynthesisandotherextraordinarilylongunbrokenanswer");
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    const prompt = await screen.findByText("Photosynthesisandotherextraordinarilylongunbrokenwords?");
    expect(prompt.closest('[class*="[overflow-wrap:anywhere]"]')).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Reveal answer" }));
    const answer = await screen.findByText("Photosynthesisandotherextraordinarilylongunbrokenanswer");
    expect(answer.closest('[class*="[overflow-wrap:anywhere]"]')).not.toBeNull();
  });

  it("shows the first card's prompt without ever fetching its answer", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "What is the generation effect?")]));
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText("What is the generation effect?")).toBeInTheDocument());
    expect(revealCardAnswerMock).not.toHaveBeenCalled();
  });
  it("P2-16: offers no Speak control when the browser has no speech recognition, and shows/wires one that appends to the typed answer when it does", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Dictation prompt")]));
    const user = userEvent.setup();
    const { unmount } = render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("Dictation prompt")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Speak" })).not.toBeInTheDocument();
    unmount();

    FakeRecognizer.made = [];
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
    try {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Dictation prompt")]));
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
      await waitFor(() => expect(screen.getByText("Dictation prompt")).toBeInTheDocument());
      expect(FakeRecognizer.made).toHaveLength(0);

      await user.type(screen.getByPlaceholderText(/Type what you remember/), "the");
      await user.click(screen.getByRole("button", { name: "Speak" }));
      act(() => heard().hear("hippocampus"));

      expect(screen.getByPlaceholderText(/Type what you remember/)).toHaveValue("the hippocampus");
      expect(revealCardAnswerMock).not.toHaveBeenCalled();
      expect(getAnswerFeedbackMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("asking for the answer cuts the microphone at once; nothing heard later gets into the given answer, and no Speak stays beside it", async () => {
    FakeRecognizer.made = [];
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
    try {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Speak then reveal")]));
      let answer: (v: string) => void = () => {};
      revealCardAnswerMock.mockReturnValue(new Promise<string>((r) => (answer = r)));
      const user = userEvent.setup();
      const view = render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
      await screen.findByText("Speak then reveal");
      await user.click(screen.getByRole("button", { name: "Speak" }));
      act(() => heard().hear("my answer"));
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      expect(heard().log).toEqual(["start", "abort"]);
      expect(screen.getByRole("button", { name: "Speak" })).toBeDisabled();
      act(() => heard().hear("too late"));
      await act(async () => answer("The real answer"));
      await screen.findByText("The real answer");
      expect(screen.getByPlaceholderText(/Type what you remember/)).toHaveValue("my answer");
      expect(screen.queryByRole("button", { name: "Speak" })).not.toBeInTheDocument();
      view.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("closing the review cuts the microphone", async () => {
    FakeRecognizer.made = [];
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
    try {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Speak then close")]));
      const user = userEvent.setup();
      const view = render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
      await screen.findByText("Speak then close");
      await user.click(screen.getByRole("button", { name: "Speak" }));
      view.rerender(<RetrievalSessionOverlay open={false} onClose={vi.fn()} />);
      expect(heard().log).toEqual(["start", "abort"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the answer box says when it is full", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Full box")]));
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await screen.findByText("Full box");
    const box = screen.getByPlaceholderText(/Type what you remember/);
    fireEvent.change(box, { target: { value: "a".repeat(19_999) } });
    expect(screen.queryByText("The box is full (20000 characters).")).toBeNull();
    fireEvent.change(box, { target: { value: "a".repeat(20_000) } });
    expect(screen.getByText("The box is full (20000 characters).")).toBeInTheDocument();
  });
  it("only fetches the answer after Reveal is tapped -- the non-negotiable invariant, at the component boundary", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Prompt one")]));
    revealCardAnswerMock.mockResolvedValue("The real answer");
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText("Prompt one")).toBeInTheDocument());
    expect(screen.queryByText("The real answer")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reveal answer" }));

    expect(revealCardAnswerMock).toHaveBeenCalledWith("c1");
    await waitFor(() => expect(screen.getByText("The real answer")).toBeInTheDocument());
  });

  it("grading calls gradeCard with the session id, card id, rating, and typed answer, then finishes on the last card", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
    revealCardAnswerMock.mockResolvedValue("Answer text");
    finishSessionMock.mockResolvedValue({
      currentStreak: 1, streakDays: 1,
      longestStreak: 1,
      freezesAvailable: 0,
      totalReviews: 1,
      totalSessions: 1,
      freezeConsumed: null,
      effortfulWin: null,
      dueTomorrow: 0,
      cardsReviewed: 1,
      studyMethods: [],
    });
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    await user.type(screen.getByPlaceholderText(/Type what you remember/), "my recall");
    await user.click(screen.getByRole("button", { name: "Reveal answer" }));
    await waitFor(() => expect(screen.getByText("Answer text")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Good" }));

    expect(fetchCurrentCardStateMock).toHaveBeenCalledWith("c1");
    expect(enqueuePendingReviewMock).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ cardId: "c1", rating: 3, answeredText: "my recall" })
    );
    expect(replayPendingReviewsMock).toHaveBeenCalledWith({}, {}, "sess-1");
    await waitFor(() => expect(finishSessionMock).toHaveBeenCalledWith("sess-1"));
    await waitFor(() => expect(screen.getByText("Session complete.")).toBeInTheDocument());
  });

  it("15e P6: the end screen says how many cards were reviewed (one card: singular), and the clock above a card is a real running clock, not '0m'", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      finishSessionMock.mockResolvedValue({ currentStreak: 1, streakDays: 1, longestStreak: 1, freezesAvailable: 0, totalReviews: 1, totalSessions: 1, freezeConsumed: null, effortfulWin: null, dueTomorrow: 0, cardsReviewed: 1, studyMethods: [] });
      const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      expect(screen.getByTestId("card-clock")).toHaveTextContent("0:00");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(7_000);
      });
      expect(screen.getByTestId("card-clock")).toHaveTextContent(/^0:0[6-8]$/); // seconds really count up
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Good" }));
      await waitFor(() => expect(screen.getByText("Session complete.")).toBeInTheDocument());
      expect(screen.getByTestId("cards-reviewed")).toHaveTextContent("You reviewed 1 card.");
      expect(screen.getByTestId("cards-reviewed")).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("15e P6: the summary shows the database's count when it is larger (a session opened again later), and never fewer than the cards graded on this screen", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
    revealCardAnswerMock.mockResolvedValue("Answer text");
    finishSessionMock.mockResolvedValue({ currentStreak: 1, streakDays: 1, longestStreak: 1, freezesAvailable: 0, totalReviews: 9, totalSessions: 2, freezeConsumed: null, effortfulWin: null, dueTomorrow: 0, cardsReviewed: 8, studyMethods: [] });
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Reveal answer" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Easy" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Easy" }));
    await waitFor(() => expect(screen.getByTestId("cards-reviewed")).toHaveTextContent("You reviewed 8 cards."));
    expect(screen.getByTestId("cards-reviewed")).toBeVisible();
  });

  it("15e P6: when the database count is 0 (its count failed, or the grade is still queued) the screen's own count shows", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
    revealCardAnswerMock.mockResolvedValue("Answer text");
    finishSessionMock.mockResolvedValue({ currentStreak: 1, streakDays: 1, longestStreak: 1, freezesAvailable: 0, totalReviews: 1, totalSessions: 1, freezeConsumed: null, effortfulWin: null, dueTomorrow: 0, cardsReviewed: 0, studyMethods: [] });
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Reveal answer" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Good" }));
    await waitFor(() => expect(screen.getByTestId("cards-reviewed")).toHaveTextContent("You reviewed 1 card."));
  });

  it("an empty typed answer is submitted as-is, never blocked", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
    revealCardAnswerMock.mockResolvedValue("Answer text");
    finishSessionMock.mockResolvedValue({
      currentStreak: 1, streakDays: 1,
      longestStreak: 1,
      freezesAvailable: 0,
      totalReviews: 1,
      totalSessions: 1,
      freezeConsumed: null,
      effortfulWin: null,
      dueTomorrow: 2,
      cardsReviewed: 1,
      studyMethods: [],
    });
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Reveal answer" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Again" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Again" }));

    expect(enqueuePendingReviewMock).toHaveBeenCalledWith({}, expect.objectContaining({ answeredText: "", rating: 1 }));
  });

  it("session-complete shows a real effortful-win callout when the RPC reports one, never fabricated when it doesn't", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
    revealCardAnswerMock.mockResolvedValue("Answer text");
    finishSessionMock.mockResolvedValue({
      currentStreak: 4, streakDays: 4,
      longestStreak: 4,
      freezesAvailable: 2,
      totalReviews: 20,
      totalSessions: 4,
      freezeConsumed: null,
      effortfulWin: { kind: "deck_complete", bookId: "b1", bookTitle: "Meditations" },
      dueTomorrow: 3,
      cardsReviewed: 1,
      studyMethods: [],
    });
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Reveal answer" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Easy" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Easy" }));

    await waitFor(() => expect(screen.getByText(/Meditations/)).toBeInTheDocument());
    expect(screen.getByText("3 cards due tomorrow.")).toBeInTheDocument();
  });

  // One compact line naming the taxonomy's own labels (same vocabulary everywhere, and nothing
  // rendered for an empty array, so this never becomes a row of greyed-out unavailable modes).
  it("session-complete shows a single compact line of study-method labels when the session recorded any", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
    revealCardAnswerMock.mockResolvedValue("Answer text");
    finishSessionMock.mockResolvedValue({
      currentStreak: 1, streakDays: 1,
      longestStreak: 1,
      freezesAvailable: 0,
      totalReviews: 1,
      totalSessions: 1,
      freezeConsumed: null,
      effortfulWin: null,
      dueTomorrow: 0,
      cardsReviewed: 1,
      studyMethods: ["retrieval", "interleave"],
    });
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Reveal answer" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Easy" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Easy" }));

    await waitFor(() => expect(screen.getByText("Session complete.")).toBeInTheDocument());
    expect(screen.getByText("Retrieval · Interleave")).toBeInTheDocument();
  });

  it("session-complete renders no study-method line at all when the session recorded none", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
    revealCardAnswerMock.mockResolvedValue("Answer text");
    finishSessionMock.mockResolvedValue({
      currentStreak: 1, streakDays: 1,
      longestStreak: 1,
      freezesAvailable: 0,
      totalReviews: 1,
      totalSessions: 1,
      freezeConsumed: null,
      effortfulWin: null,
      dueTomorrow: 0,
      cardsReviewed: 1,
      studyMethods: [],
    });
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Reveal answer" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Easy" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Easy" }));

    await waitFor(() => expect(screen.getByText("Session complete.")).toBeInTheDocument());
    // "Retrieval" alone would also match the dialog's own sr-only title
    // ("Retrieval session") -- Interleave/Draft have no such collision and
    // are enough to prove no chip line rendered.
    expect(screen.queryByText(/Interleave|Draft/)).not.toBeInTheDocument();
  });


  async function openRevealedCard() {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "What is the generation effect?")]));
    revealCardAnswerMock.mockResolvedValue("Retrieval beats re-reading");
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("What is the generation effect?")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Reveal answer" }));
    await waitFor(() => expect(screen.getByText("Retrieval beats re-reading")).toBeInTheDocument());
    return user;
  }

  it("feedback later: a queued answer says the agent will add feedback on its next run, and the grade buttons stay live", async () => {
    getAnswerFeedbackMock.mockResolvedValue({ queued: true });
    await openRevealedCard();
    await waitFor(() => expect(screen.getByTestId("agent-feedback-pending")).toHaveTextContent("Your agent will add feedback on its next run"));
    for (const name of ["Again", "Hard", "Good", "Easy"]) expect(screen.getByRole("button", { name })).toBeEnabled();
  });


  it("feedback an agent attached to an earlier answer shows on the card, marks itself seen, and is only a suggestion", async () => {
    getCardFeedbackStateMock.mockResolvedValue({
      pending: false,
      notes: [{ id: "n1", attempt: "it helps memory", feedback: "You missed that recall itself is what strengthens it.", suggestedRating: 2, followUpQuestions: [], sourceLabel: "Written by Claude via your connector", createdAt: "2026-10-24T14:00:00Z", isNew: true }],
    });
    await openRevealedCard();
    await waitFor(() => expect(screen.getByTestId("agent-feedback-notes")).toHaveTextContent("You missed that recall itself is what strengthens it."));
    expect(screen.getByTestId("agent-feedback-notes")).toHaveTextContent("Suggested then: Hard (your call)");
    expect(screen.getByTestId("agent-feedback-notes")).toHaveTextContent("Written by Claude via your connector");
    await waitFor(() => expect(markCardFeedbackSeenMock).toHaveBeenCalledWith(["n1"]));
    // never a gate or a preselection
    for (const name of ["Again", "Hard", "Good", "Easy"]) expect(screen.getByRole("button", { name })).toBeEnabled();
  });


  it("with nothing queued and no notes (every key holder, every no-agent user) the card shows nothing extra", async () => {
    await openRevealedCard();
    await waitFor(() => expect(getCardFeedbackStateMock).toHaveBeenCalled());
    expect(screen.queryByTestId("agent-feedback-pending")).not.toBeInTheDocument();
    expect(screen.queryByTestId("agent-feedback-notes")).not.toBeInTheDocument();
  });



  describe("AI answer feedback (opt-in, user's own key)", () => {
    it("is called ONLY after reveal, never before -- with the card id and the exact answer the user typed", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.type(screen.getByPlaceholderText(/Type what you remember/), "my recall");
      expect(getAnswerFeedbackMock).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Reveal answer" }));

      await waitFor(() => expect(getAnswerFeedbackMock).toHaveBeenCalledWith("c1", "my recall"));
    });

    it("null (no key / provider down / rate-limited / malformed) renders NOTHING -- no empty state, no prompt to add a key, screen indistinguishable from before this feature existed", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      getAnswerFeedbackMock.mockResolvedValue(null);
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      await waitFor(() => expect(getAnswerFeedbackMock).toHaveBeenCalled());

      // Give the resolved (null) promise a tick to apply, then assert
      // absence of every trace this feature could leave.
      await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeInTheDocument());
      expect(screen.queryByText(/AI suggests/)).not.toBeInTheDocument();
      expect(screen.queryByText(/unavailable/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/add.*key/i)).not.toBeInTheDocument();
    });

    it("a rejected request (network failure) also renders nothing -- same as any other null path, never surfaced as an error", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      getAnswerFeedbackMock.mockRejectedValue(new Error("network"));
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      await waitFor(() => expect(getAnswerFeedbackMock).toHaveBeenCalled());
      await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeInTheDocument());

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByText(/AI suggests/)).not.toBeInTheDocument();
    });

    it("renders the feedback text and the suggested rating as a hint once it arrives", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      getAnswerFeedbackMock.mockResolvedValue({ feedback: "You had the core idea but missed the mechanism.", suggestedRating: 3 });
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));

      await waitFor(() => expect(screen.getByText("You had the core idea but missed the mechanism.")).toBeInTheDocument());
      expect(screen.getByText("AI suggests: Good")).toBeInTheDocument();
    });

    it("a suggestedRating hint never preselects or auto-submits a grade -- every grade button stays independently clickable", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      getAnswerFeedbackMock.mockResolvedValue({ feedback: "Close.", suggestedRating: 4 });
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      await waitFor(() => expect(screen.getByText("AI suggests: Easy")).toBeInTheDocument());
      expect(enqueuePendingReviewMock).not.toHaveBeenCalled();
      // The user's own tap, not the suggestion, is what grades it.
      await user.click(screen.getByRole("button", { name: "Hard" }));
      expect(enqueuePendingReviewMock).toHaveBeenCalledWith({}, expect.objectContaining({ rating: 2 }));
    });

    it("is fired-and-forgotten, never delayed or blocked: grading proceeds immediately even while the request is still pending", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      let resolveFeedback: (v: null) => void = () => {};
      getAnswerFeedbackMock.mockReturnValue(new Promise((resolve) => { resolveFeedback = resolve; }));
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeInTheDocument());

      // Grade WITHOUT ever resolving the feedback request.
      await user.click(screen.getByRole("button", { name: "Good" }));
      await waitFor(() => expect(enqueuePendingReviewMock).toHaveBeenCalled());
      expect(enqueuePendingReviewMock).toHaveBeenCalledWith({}, expect.objectContaining({ aiFeedback: null, aiSuggestedRating: null }));

      // Late arrival, after the user already moved past this card, must
      // not throw or paint onto the session-complete screen.
      resolveFeedback(null);
    });

    it("persists the feedback into the enqueued review when it arrives before grading", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      getAnswerFeedbackMock.mockResolvedValue({ feedback: "Solid recall.", suggestedRating: 3 });
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      await waitFor(() => expect(screen.getByText("AI suggests: Good")).toBeInTheDocument());

      await user.click(screen.getByRole("button", { name: "Easy" }));

      expect(enqueuePendingReviewMock).toHaveBeenCalledWith(
        {},
        expect.objectContaining({ aiFeedback: "Solid recall.", aiSuggestedRating: 3, rating: 4 })
      );
    });
  });

  describe("feedback never loses the person's answer", () => {
    it("a failed feedback request keeps what was typed, and the review is still saved with it", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      getAnswerFeedbackMock.mockRejectedValue(new Error("cut off"));
      getCardFeedbackStateMock.mockRejectedValue(new Error("cut off"));
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.type(screen.getByPlaceholderText(/Type what you remember/), "my careful recall");
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      await waitFor(() => expect(getAnswerFeedbackMock).toHaveBeenCalledWith("c1", "my careful recall"));
      await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeEnabled());
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Good" }));
      expect(enqueuePendingReviewMock).toHaveBeenCalledWith({}, expect.objectContaining({ answeredText: "my careful recall", rating: 3, aiFeedback: null }));
    });

    it("feedback that arrives after the person moved to the next card is dropped, not painted onto it", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "First prompt"), card("c2", "Second prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      let late: (v: { feedback: string; suggestedRating: null }) => void = () => {};
      getAnswerFeedbackMock.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
      // The second card's own request stays pending, so nothing else can overwrite what the first one might wrongly paint.
      getAnswerFeedbackMock.mockReturnValueOnce(new Promise(() => {}));
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
      await waitFor(() => expect(screen.getByText("First prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeEnabled());
      await user.click(screen.getByRole("button", { name: "Good" }));
      await waitFor(() => expect(screen.getByText("Second prompt")).toBeInTheDocument());
      late({ feedback: "Late words about the first card.", suggestedRating: null });
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeEnabled());
      expect(screen.queryByText("Late words about the first card.")).not.toBeInTheDocument();
    });
  });

  describe("offline queue integration", () => {
    it("a transient (offline) failure never blocks the session -- the card advances and the session finishes normally", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      replayPendingReviewsMock.mockResolvedValue({
        succeeded: [],
        failures: [{ id: "queued-1", cardId: "c1", error: "Failed to fetch", classification: "transient-retrying" }],
      });
      finishSessionMock.mockResolvedValue({
        currentStreak: 1, streakDays: 1,
        longestStreak: 1,
        freezesAvailable: 0,
        totalReviews: 0,
        totalSessions: 1,
        freezeConsumed: null,
        effortfulWin: null,
        dueTomorrow: 0,
        cardsReviewed: 1,
        studyMethods: [],
      });
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Good" }));

      await waitFor(() => expect(screen.getByText("Session complete.")).toBeInTheDocument());
      expect(screen.queryByText(/couldn.t be saved/i)).not.toBeInTheDocument();
    });

    it("a permanent failure surfaces a real error to the user rather than pretending the review saved", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt"), card("c2", "Second")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      // First call is the mount-flush effect (nothing queued yet); the
      // SECOND call is the one handleGrade triggers after enqueueing --
      // that's the one that must report the permanent failure.
      replayPendingReviewsMock.mockResolvedValueOnce({ succeeded: [], failures: [] }).mockResolvedValueOnce({
        succeeded: [],
        failures: [{ id: "queued-1", cardId: "c1", error: "submit_review: rating must be 1..4", classification: "permanent" }],
      });
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Good" }));

      await waitFor(() => expect(screen.getByText(/couldn.t be saved/i)).toBeInTheDocument());
      expect(document.body.textContent).not.toMatch(/submit_review|must be 1\.\.4/); // the database's own words are never shown (15h)
      // Still advances -- one card's permanent failure doesn't strand the rest of the session.
      await waitFor(() => expect(screen.getByText("Second")).toBeInTheDocument());
    });

    describe("15h: a rating that is lost for good is said plainly, and never with raw database text", () => {
      type Failure = { id: string; cardId: string; error: string; classification: string };
      const RAW = "submit_review: rating must be 1..4 (SQLSTATE 22023) detail: Key (card_id)=(secret-1)";
      async function gradeThrough(passes: { succeeded: string[]; failures: Failure[] }[], prompts = ["Only prompt", "Second"]) {
        loadTodaysSessionMock.mockResolvedValue(builtSession(prompts.map((p, i) => card(`c${i + 1}`, p))));
        revealCardAnswerMock.mockResolvedValue("Answer text");
        finishSessionMock.mockResolvedValue({ currentStreak: 1, streakDays: 1, longestStreak: 1, freezesAvailable: 0, totalReviews: 1, totalSessions: 1, freezeConsumed: null, effortfulWin: null, dueTomorrow: 0, cardsReviewed: 0, studyMethods: [] });
        replayPendingReviewsMock.mockReset();
        // call 1 is the mount flush; then one pass per grade
        replayPendingReviewsMock.mockResolvedValueOnce({ succeeded: [], failures: [] });
        for (const p of passes) replayPendingReviewsMock.mockResolvedValueOnce(p);
        replayPendingReviewsMock.mockResolvedValue({ succeeded: ["x"], failures: [] });
        const user = userEvent.setup();
        render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
        return user;
      }
      async function gradeCard(user: ReturnType<typeof userEvent.setup>, prompt: string) {
        await waitFor(() => expect(screen.getByText(prompt)).toBeInTheDocument());
        await user.click(screen.getByRole("button", { name: "Reveal answer" }));
        await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeInTheDocument());
        await user.click(screen.getByRole("button", { name: "Good" }));
      }

      it("a refused rating (permanent): names the card, says it was not saved, shows none of the database's words, and the session goes on", async () => {
        const user = await gradeThrough([{ succeeded: [], failures: [{ id: "q1", cardId: "c1", error: RAW, classification: "permanent" }] }]);
        await gradeCard(user, "Only prompt");
        const note = await screen.findByTestId("lost-rating-notice");
        expect(note).toHaveTextContent("Your rating for “Only prompt” couldn't be saved");
        expect(note).toHaveTextContent("ULM turned it down");
        expect(note).toHaveTextContent("will come back in a later session");
        expect(document.body.textContent).not.toMatch(/SQLSTATE|submit_review|secret-1|must be 1\.\.4/);
        await waitFor(() => expect(screen.getByText("Second")).toBeInTheDocument());
      });

      it("a rating given up on after several tries (transient-exhausted) is said too, in its own words", async () => {
        const user = await gradeThrough([{ succeeded: [], failures: [{ id: "q1", cardId: "c1", error: RAW, classification: "transient-exhausted" }] }]);
        await gradeCard(user, "Only prompt");
        const note = await screen.findByTestId("lost-rating-notice");
        expect(note).toHaveTextContent("Your rating for “Only prompt” couldn't be saved after several tries");
        expect(document.body.textContent).not.toMatch(/SQLSTATE|submit_review|secret-1/);
        await waitFor(() => expect(screen.getByText("Second")).toBeInTheDocument());
      });

      it("the message stays while the person goes on grading, and is on the end screen too, until it is dismissed", async () => {
        const user = await gradeThrough([{ succeeded: [], failures: [{ id: "q1", cardId: "c1", error: RAW, classification: "permanent" }] }]);
        await gradeCard(user, "Only prompt");
        await screen.findByTestId("lost-rating-notice");
        await gradeCard(user, "Second");
        await waitFor(() => expect(screen.getByText("Session complete.")).toBeInTheDocument());
        expect(screen.getByTestId("lost-rating-notice")).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Dismiss lost rating message" }));
        expect(screen.queryByTestId("lost-rating-notice")).not.toBeInTheDocument();
      });

      it("a long card prompt is shortened in the message", async () => {
        const long = "Why does spacing out the repetitions of a fact make it last so much longer than cramming it all in one evening?";
        const user = await gradeThrough([{ succeeded: [], failures: [{ id: "q1", cardId: "c1", error: RAW, classification: "permanent" }] }], [long, "Second"]);
        await gradeCard(user, long);
        const note = await screen.findByTestId("lost-rating-notice");
        expect(note.textContent).toContain("…");
        expect(note.textContent).not.toContain("cramming it all in one evening");
      });

      it("two lost ratings in one pass: one message with the count (and the first card named)", async () => {
        const user = await gradeThrough([
          { succeeded: [], failures: [{ id: "q1", cardId: "c1", error: RAW, classification: "permanent" }, { id: "q2", cardId: "c2", error: RAW, classification: "transient-exhausted" }] },
        ]);
        await gradeCard(user, "Only prompt");
        const note = await screen.findByTestId("lost-rating-notice");
        expect(note).toHaveTextContent("2 ratings couldn't be saved");
        expect(note).toHaveTextContent("Only prompt");
      });

      it("a rating from an earlier session (a card not in this one) is called 'An earlier rating'", async () => {
        const user = await gradeThrough([{ succeeded: [], failures: [{ id: "old", cardId: "not-here", error: RAW, classification: "permanent" }] }]);
        await gradeCard(user, "Only prompt");
        expect(await screen.findByTestId("lost-rating-notice")).toHaveTextContent("An earlier rating couldn't be saved");
      });

      it("the same lost rating reported twice is one message, not two", async () => {
        const f = { id: "q1", cardId: "c1", error: RAW, classification: "permanent" };
        const user = await gradeThrough([{ succeeded: [], failures: [f] }, { succeeded: [], failures: [f] }]);
        await gradeCard(user, "Only prompt");
        await screen.findByTestId("lost-rating-notice");
        await gradeCard(user, "Second");
        await waitFor(() => expect(screen.getByText("Session complete.")).toBeInTheDocument());
        expect(screen.getByTestId("lost-rating-notice").textContent).not.toMatch(/2 ratings/);
      });

      it("a lost rating found by the flush when the session opens (an earlier interrupted session) is said too", async () => {
        loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
        replayPendingReviewsMock.mockReset();
        replayPendingReviewsMock.mockResolvedValue({ succeeded: [], failures: [{ id: "old", cardId: "gone", error: RAW, classification: "transient-exhausted" }] });
        render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
        expect(await screen.findByTestId("lost-rating-notice")).toHaveTextContent("An earlier rating couldn't be saved");
        expect(document.body.textContent).not.toMatch(/SQLSTATE|submit_review/);
      });

      it("a rating that is only WAITING (transient-retrying) is not a lost one: the waiting notice shows, no lost message", async () => {
        const user = await gradeThrough([{ succeeded: [], failures: [{ id: "q1", cardId: "c1", error: "Failed to fetch", classification: "transient-retrying" }] }]);
        await gradeCard(user, "Only prompt");
        await waitFor(() => expect(screen.getByText("Second")).toBeInTheDocument());
        expect(screen.queryByTestId("lost-rating-notice")).not.toBeInTheDocument();
        // and the person is told it is waiting (not saved yet, kept on this device, will be sent)
        expect(screen.getByTestId("grade-queued-notice")).toHaveTextContent(/isn.t saved yet. It is kept on this device and will be saved when ULM answers/);
      });

      it("the waiting message does not show when the answer was saved", async () => {
        const user = await gradeThrough([{ succeeded: ["q1"], failures: [] }]);
        await gradeCard(user, "Only prompt");
        await waitFor(() => expect(screen.getByText("Second")).toBeInTheDocument());
        expect(screen.queryByTestId("grade-queued-notice")).not.toBeInTheDocument();
      });
    });

    describe("15g: 'You reviewed N cards' counts only ratings that were saved or are safely queued", () => {
      async function twoCardSession(firstPass: { succeeded: string[]; failures: { id: string; cardId: string; error: string; classification: string }[] }) {
        loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt"), card("c2", "Second")]));
        revealCardAnswerMock.mockResolvedValue("Answer text");
        finishSessionMock.mockResolvedValue({ currentStreak: 1, streakDays: 1, longestStreak: 1, freezesAvailable: 0, totalReviews: 1, totalSessions: 1, freezeConsumed: null, effortfulWin: null, dueTomorrow: 0, cardsReviewed: 0, studyMethods: [] });
        // call 1: the mount flush; call 2: the first grade; call 3: the second grade (fine)
        replayPendingReviewsMock.mockReset().mockResolvedValueOnce({ succeeded: [], failures: [] }).mockResolvedValueOnce(firstPass).mockResolvedValue({ succeeded: ["x"], failures: [] });
        const user = userEvent.setup();
        render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
        for (const prompt of ["Only prompt", "Second"]) {
          await waitFor(() => expect(screen.getByText(prompt)).toBeInTheDocument());
          await user.click(screen.getByRole("button", { name: "Reveal answer" }));
          await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeInTheDocument());
          await user.click(screen.getByRole("button", { name: "Good" }));
        }
        await waitFor(() => expect(screen.getByTestId("cards-reviewed")).toBeInTheDocument());
      }

      it("a rating that failed for good (permanent) is not counted: 1 of 2", async () => {
        await twoCardSession({ succeeded: [], failures: [{ id: "q1", cardId: "c1", error: "rating must be 1..4", classification: "permanent" }] });
        expect(screen.getByTestId("cards-reviewed")).toHaveTextContent("You reviewed 1 card.");
      });
      it("a rating given up on after too many tries (transient-exhausted) is not counted either", async () => {
        await twoCardSession({ succeeded: [], failures: [{ id: "q1", cardId: "c1", error: "network", classification: "transient-exhausted" }] });
        expect(screen.getByTestId("cards-reviewed")).toHaveTextContent("You reviewed 1 card.");
      });
      it("a rating still queued on this device (transient-retrying: it will be sent) IS counted: 2 of 2", async () => {
        await twoCardSession({ succeeded: [], failures: [{ id: "q1", cardId: "c1", error: "network", classification: "transient-retrying" }] });
        expect(screen.getByTestId("cards-reviewed")).toHaveTextContent("You reviewed 2 cards.");
      });
      it("a failure of ANOTHER card's earlier queued rating does not un-count this card", async () => {
        await twoCardSession({ succeeded: [], failures: [{ id: "q0", cardId: "other-card", error: "rating must be 1..4", classification: "permanent" }] });
        expect(screen.getByTestId("cards-reviewed")).toHaveTextContent("You reviewed 2 cards.");
      });
    });

    it("flushes any leftover queued reviews from an earlier interrupted session as soon as the session id is known", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(replayPendingReviewsMock).toHaveBeenCalledWith({}, {}, "sess-1"));
    });
  });
  describe("lesson context on card reveal (mechanism / action_template, read-only)", () => {
    it("is called ONLY after reveal, never before -- with the card's lessonId", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      expect(revealLessonContextMock).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Reveal answer" }));

      await waitFor(() => expect(revealLessonContextMock).toHaveBeenCalledWith("lesson-c1"));
    });

    it("renders mechanism as 'Why it works' and actionTemplate as 'Try this' once both arrive", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      revealLessonContextMock.mockResolvedValue({
        mechanism: "Spaced repetition beats cramming because it exploits the forgetting curve.",
        actionTemplate: "This week, review one card daily instead of all at once.",
      });
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));

      expect(await screen.findByText("Why it works")).toBeInTheDocument();
      expect(screen.getByText("Spaced repetition beats cramming because it exploits the forgetting curve.")).toBeInTheDocument();
      expect(screen.getByText("Try this")).toBeInTheDocument();
      expect(screen.getByText("This week, review one card daily instead of all at once.")).toBeInTheDocument();
    });

    it("a lesson with neither field renders neither section -- a real, non-error state, never fabricated", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      revealLessonContextMock.mockResolvedValue({ mechanism: null, actionTemplate: null });
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));

      await waitFor(() => expect(screen.getByRole("button", { name: "Good" })).toBeInTheDocument());
      expect(screen.queryByText("Why it works")).not.toBeInTheDocument();
      expect(screen.queryByText("Try this")).not.toBeInTheDocument();
    });

    it("only mechanism present renders only 'Why it works', not an empty 'Try this' section", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      revealLessonContextMock.mockResolvedValue({ mechanism: "It works because of X.", actionTemplate: null });
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));

      expect(await screen.findByText("Why it works")).toBeInTheDocument();
      expect(screen.queryByText("Try this")).not.toBeInTheDocument();
    });

    it("a rejected lesson-context request never blocks or errors reveal -- the answer still shows, no alert", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Only prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      revealLessonContextMock.mockRejectedValue(new Error("network"));
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("Only prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));

      await waitFor(() => expect(screen.getByText("Answer text")).toBeInTheDocument());
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByText("Why it works")).not.toBeInTheDocument();
      expect(screen.queryByText("Try this")).not.toBeInTheDocument();
    });

    it("resets between cards -- a stale mechanism from the previous card never bleeds onto the next one", async () => {
      loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "First prompt"), card("c2", "Second prompt")]));
      revealCardAnswerMock.mockResolvedValue("Answer text");
      revealLessonContextMock.mockResolvedValueOnce({ mechanism: "First mechanism.", actionTemplate: null });
      const user = userEvent.setup();
      render(<RetrievalSessionOverlay open onClose={vi.fn()} />);

      await waitFor(() => expect(screen.getByText("First prompt")).toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: "Reveal answer" }));
      expect(await screen.findByText("First mechanism.")).toBeInTheDocument();

      revealLessonContextMock.mockResolvedValue({ mechanism: null, actionTemplate: null });
      await user.click(screen.getByRole("button", { name: "Good" }));

      await waitFor(() => expect(screen.getByText("Second prompt")).toBeInTheDocument());
      expect(screen.queryByText("First mechanism.")).not.toBeInTheDocument();
    });
  });

});
