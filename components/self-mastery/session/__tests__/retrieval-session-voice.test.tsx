import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FakeRecognizer, heard } from "@/components/shared/__tests__/fake-recognizer";
import type { BuiltSession, SessionCard } from "@/lib/self-mastery/session/types";

const loadTodaysSessionMock = vi.fn();
const revealCardAnswerMock = vi.fn();
const revealLessonContextMock = vi.fn();
const fetchCurrentCardStateMock = vi.fn();
const finishSessionMock = vi.fn();
const logSelfExplanationMock = vi.fn();

vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({
  loadTodaysSession: () => loadTodaysSessionMock(),
  revealCardAnswer: (cardId: string) => revealCardAnswerMock(cardId),
  revealLessonContext: (lessonId: string) => revealLessonContextMock(lessonId),
  fetchCurrentCardState: (cardId: string) => fetchCurrentCardStateMock(cardId),
  finishSession: (sessionId: string) => finishSessionMock(sessionId),
  logSelfExplanation: (input: unknown) => logSelfExplanationMock(input),
  revalidateAfterReview: () => undefined,
}));
vi.mock("@/app/(app)/personal/answer-feedback-actions", () => ({
  getAnswerFeedback: async () => null,
  getCardFeedbackState: async () => ({ notes: [], pending: false }),
  markCardFeedbackSeen: async () => {},
}));
const enqueuePendingReviewMock = vi.fn(async () => undefined);
vi.mock("@/lib/self-mastery/session/offline-queue", () => ({
  enqueuePendingReview: () => enqueuePendingReviewMock(),
  replayPendingReviews: async () => ({ succeeded: ["q"], failures: [] }),
  localStorageAdapter: {},
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
// the "in your own words" step after every card, so a test reaches it after one grade
vi.mock("../build-card-sequence", async (importActual) => ({
  ...(await importActual<typeof import("../build-card-sequence")>()),
  rollNextInterstitialGap: () => 1,
}));

import { RetrievalSessionOverlay, voiceAnswersKey, VOICE_ANSWERS_DENIED, ownWordsPrompt } from "../retrieval-session-overlay";

function card(id: string, prompt: string): SessionCard {
  return { id, lessonId: `lesson-${id}`, bookId: "book-1", promptType: "free_recall", prompt, reason: "due", queuePosition: 0 };
}
function builtSession(cards: SessionCard[]): BuiltSession {
  return {
    session: { id: "sess-1", userId: "user-1", localDate: "2026-12-14", startedAt: "2026-12-14T12:00:00Z", endedAt: null, cardsReviewed: 0, newCardsIntroduced: 0 },
    plan: { warmUp: [], due: cards, fresh: [], closer: null },
    settings: { sessionTargetMinutes: 8, dailyNewLimit: 5, aiGradingEnabled: true, desiredRetention: 0.9 },
    fsrsWeights: null,
    overflowDueCount: 0,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  FakeRecognizer.made = [];
  loadTodaysSessionMock.mockReset();
  revealCardAnswerMock.mockReset().mockResolvedValue("The answer");
  revealLessonContextMock.mockReset().mockResolvedValue({ mechanism: null, actionTemplate: null, title: "The generation effect" });
  fetchCurrentCardStateMock.mockReset().mockResolvedValue(null);
  finishSessionMock.mockReset().mockResolvedValue({ cardsReviewed: 2, streakDays: null, effortfulWin: null, studyMethods: [], dueTomorrow: 0 });
  logSelfExplanationMock.mockReset().mockResolvedValue(undefined);
  enqueuePendingReviewMock.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("voice answers", () => {
  it("is hidden where the browser can't listen", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "No mic here")]));
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await screen.findByText("No mic here");
    expect(screen.queryByTestId("voice-answers-toggle")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Driving mode/ })).toBeInTheDocument();
  });

  it("one switch: remembered for this person, listening starts by itself on every card, 'show answer' reveals", async () => {
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "First question"), card("c2", "Second question")]));
    const user = userEvent.setup();
    const view = render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await screen.findByText("First question");
    expect(FakeRecognizer.made).toHaveLength(0);

    await user.click(screen.getByTestId("voice-answers-toggle"));
    expect(screen.getByTestId("voice-answers-toggle")).toHaveTextContent("Voice answers: on");
    expect(window.localStorage.getItem(voiceAnswersKey("user-1"))).toBe("on");
    expect(heard().log).toEqual(["start"]); // no tap on Speak

    act(() => heard().hear("generating it yourself"));
    expect(screen.getByPlaceholderText(/Type what you remember/)).toHaveValue("generating it yourself");
    act(() => heard().hear("show answer"));
    await screen.findByText("The answer");
    expect(revealCardAnswerMock).toHaveBeenCalledWith("c1");
    expect(screen.getByPlaceholderText(/Type what you remember/)).toHaveValue("generating it yourself");

    // grade, then the "own words" step, then the next card: listening starts again by itself
    await user.click(screen.getByRole("button", { name: "Good" }));
    await user.click(await screen.findByRole("button", { name: "Skip" }));
    await screen.findByText("Second question");
    expect(FakeRecognizer.made).toHaveLength(2);
    expect(heard().log).toEqual(["start"]);
    view.unmount();

    // opened again later: still on
    FakeRecognizer.made = [];
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await screen.findByText("First question");
    expect(screen.getByTestId("voice-answers-toggle")).toHaveTextContent("Voice answers: on");
    expect(FakeRecognizer.made).toHaveLength(1);
  });

  it("a refused microphone turns the switch off and says why in plain words", async () => {
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
    window.localStorage.setItem(voiceAnswersKey("user-1"), "on");
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Mic question")]));
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await screen.findByText("Mic question");
    await waitFor(() => expect(FakeRecognizer.made).toHaveLength(1));
    act(() => {
      heard().onerror?.({ error: "not-allowed" });
      heard().onend?.();
    });
    expect(await screen.findByTestId("voice-answers-note")).toHaveTextContent(VOICE_ANSWERS_DENIED);
    expect(screen.getByTestId("voice-answers-toggle")).toHaveTextContent("Voice answers: off");
    expect(window.localStorage.getItem(voiceAnswersKey("user-1"))).toBeNull();
  });
});

describe("in your own words", () => {
  it("names the lesson of the card just graded, and logs the same prompt", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Q one"), card("c2", "Q two")]));
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await screen.findByText("Q one");
    await user.click(screen.getByRole("button", { name: "Reveal answer" }));
    await user.click(await screen.findByRole("button", { name: "Good" }));
    expect(await screen.findByTestId("own-words-prompt")).toHaveTextContent("Explain “The generation effect” in one sentence. Not graded.");
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await screen.findByText("Q two");
    expect(logSelfExplanationMock).toHaveBeenCalledWith(expect.objectContaining({ lessonId: "lesson-c1", prompt: ownWordsPrompt("The generation effect") }));
  });

  it("without a title it still asks, in general words", () => {
    expect(ownWordsPrompt(null)).toBe("Put this lesson in your own words. Not graded.");
    expect(ownWordsPrompt("  ")).toBe("Put this lesson in your own words. Not graded.");
  });
});

describe("driving mode from the session screen", () => {
  it("opens over the session, saves no rating, and Stop goes back to the same card", async () => {
    loadTodaysSessionMock.mockResolvedValue(builtSession([card("c1", "Drive question")]));
    const user = userEvent.setup();
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await screen.findByText("Drive question");
    await user.click(screen.getByRole("button", { name: /Driving mode/ }));
    expect(screen.getByTestId("driving-mode")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reveal answer" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Stop/ }));
    expect(screen.queryByTestId("driving-mode")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reveal answer" })).toBeInTheDocument();
    expect(enqueuePendingReviewMock).not.toHaveBeenCalled();
    expect(finishSessionMock).not.toHaveBeenCalled();
  });
});
