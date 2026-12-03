import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RetrievalSessionOverlay } from "../retrieval-session-overlay";
import { SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import type { BuiltSession, SessionCard } from "@/lib/self-mastery/session/types";

// The review screen when ULM stops answering (P8) or the person was signed out in another tab (P13). The thing that matters most:
// a grade that got no answer must never be queued twice (a double rating is a corrupted schedule in an append-only table).

const loadTodaysSessionMock = vi.fn();
const revealCardAnswerMock = vi.fn();
const fetchCurrentCardStateMock = vi.fn();
const finishSessionMock = vi.fn();
vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({
  loadTodaysSession: () => loadTodaysSessionMock(),
  revealCardAnswer: (id: string) => revealCardAnswerMock(id),
  revealLessonContext: async () => ({ mechanism: null, actionTemplate: null }),
  fetchCurrentCardState: (id: string) => fetchCurrentCardStateMock(id),
  finishSession: (id: string) => finishSessionMock(id),
  logSelfExplanation: async () => undefined,
  revalidateAfterReview: async () => undefined,
}));
vi.mock("@/app/(app)/personal/answer-feedback-actions", () => ({
  getAnswerFeedback: async () => null,
  getCardFeedbackState: async () => ({ notes: [], pending: false }),
  markCardFeedbackSeen: async () => undefined,
}));
const enqueue = vi.fn(async (_s: unknown, _r: unknown) => undefined);
const replay = vi.fn(async (_c: unknown, _s: unknown, _id: string) => ({ succeeded: ["x"], failures: [] as { id: string; cardId: string; error: string; classification: string }[] }));
vi.mock("@/lib/self-mastery/session/offline-queue", () => ({
  enqueuePendingReview: (s: unknown, r: unknown) => enqueue(s, r),
  replayPendingReviews: (c: unknown, s: unknown, id: string) => replay(c, s, id),
  localStorageAdapter: {},
}));
const getSession = vi.fn(async () => ({ data: { session: { access_token: "t" } as object | null } }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: () => getSession() } }) }));

const card = (id: string, prompt: string): SessionCard => ({ id, lessonId: `lesson-${id}`, bookId: "b", promptType: "free_recall", prompt, reason: "due", queuePosition: 0 });
const session = (cards: SessionCard[]): BuiltSession => ({
  session: { id: "sess-1", userId: "u", localDate: "2026-09-01", startedAt: "2026-09-01T12:00:00Z", endedAt: null, cardsReviewed: 0, newCardsIntroduced: 0 },
  plan: { warmUp: [], due: cards, fresh: [], closer: null },
  settings: { sessionTargetMinutes: 8, dailyNewLimit: 5, aiGradingEnabled: true, desiredRetention: 0.9 },
  fsrsWeights: null,
  overflowDueCount: 0,
});
const never = () => new Promise<never>(() => undefined);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  [loadTodaysSessionMock, revealCardAnswerMock, fetchCurrentCardStateMock, finishSessionMock, enqueue, replay].forEach((m) => m.mockClear());
  getSession.mockReset().mockResolvedValue({ data: { session: { access_token: "t" } } });
  loadTodaysSessionMock.mockResolvedValue(session([card("c1", "First prompt"), card("c2", "Second prompt")]));
  revealCardAnswerMock.mockResolvedValue("An answer");
  fetchCurrentCardStateMock.mockResolvedValue(null);
  replay.mockResolvedValue({ succeeded: ["x"], failures: [] });
  finishSessionMock.mockResolvedValue({ currentStreak: 1, streakDays: 1, longestStreak: 1, freezesAvailable: 0, totalReviews: 1, totalSessions: 1, freezeConsumed: null, effortfulWin: null, dueTomorrow: 0, studyMethods: [], cardsReviewed: 1 });
});
afterEach(() => {
  vi.useRealTimers();
});

async function toRevealed() {
  const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
  render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
  await waitFor(() => expect(screen.getByText("First prompt")).toBeInTheDocument());
  await user.type(screen.getByPlaceholderText(/Type what you remember/), "my recall");
  await user.click(screen.getByRole("button", { name: "Reveal answer" }));
  await waitFor(() => expect(screen.getByText("An answer")).toBeInTheDocument());
  return user;
}
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

describe("grading when ULM does not answer", () => {
  it("reading the card's state gets no answer: a plain error after the limit, nothing queued, the same Grade buttons live, the typed answer kept, and a second try queues it once", async () => {
    const user = await toRevealed();
    fetchCurrentCardStateMock.mockReturnValueOnce(never());
    await user.click(screen.getByRole("button", { name: "Good" }));
    await pass(SAVE_TIMEOUT_MS + 100);
    expect(screen.getByRole("alert")).toHaveTextContent(/may not have been saved/);
    expect(enqueue).not.toHaveBeenCalled();
    expect(screen.getByText("An answer")).toBeInTheDocument(); // still on this card
    await user.click(screen.getByRole("button", { name: "Good" }));
    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    expect(enqueue).toHaveBeenCalledWith({}, expect.objectContaining({ cardId: "c1", rating: 3, answeredText: "my recall" }));
  });

  it("SENDING the grade gets no answer: it stays queued exactly once, the session moves on, and nothing re-queues it (no double rating)", async () => {
    const user = await toRevealed();
    replay.mockReturnValueOnce(never());
    await user.click(screen.getByRole("button", { name: "Good" }));
    await pass(SAVE_TIMEOUT_MS + 100);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("grade-queued-notice")).toHaveTextContent(/may not have been saved/);
    expect(screen.getByTestId("grade-queued-notice")).toHaveTextContent(/kept on this device/);
    await waitFor(() => expect(screen.getByText("Second prompt")).toBeInTheDocument());
    // Nothing the screen does from here queues card 1 again.
    expect(enqueue.mock.calls.filter((c) => (c[1] as { cardId: string }).cardId === "c1")).toHaveLength(1);
  });

  it("a grade whose send says 'can't be reached' also stays queued once and keeps moving", async () => {
    const user = await toRevealed();
    replay.mockRejectedValueOnce(Object.assign(new Error("masked"), { digest: "ULM_UNAVAILABLE" }));
    await user.click(screen.getByRole("button", { name: "Good" }));
    await waitFor(() => expect(screen.getByTestId("grade-queued-notice")).toHaveTextContent(/can't be reached/));
    expect(enqueue).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByText("Second prompt")).toBeInTheDocument());
  });

  it("signed out in another tab: says so with a sign-in link, the answers stay on the device, still queued once", async () => {
    const user = await toRevealed();
    getSession.mockResolvedValue({ data: { session: null } });
    replay.mockRejectedValueOnce(new Error("masked"));
    await user.click(screen.getByRole("button", { name: "Good" }));
    await waitFor(() => expect(screen.getByTestId("grade-queued-notice")).toHaveTextContent(/signed out/));
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toMatch(/^\/login/);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it("a normal grade shows no notice at all", async () => {
    const user = await toRevealed();
    await user.click(screen.getByRole("button", { name: "Good" }));
    await waitFor(() => expect(screen.getByText("Second prompt")).toBeInTheDocument());
    expect(screen.queryByTestId("grade-queued-notice")).not.toBeInTheDocument();
    expect(enqueue).toHaveBeenCalledTimes(1);
  });
});

describe("the other calls of the review screen end too", () => {
  it("loading today's session that never answers ends in the error state, not an endless 'Loading'", async () => {
    loadTodaysSessionMock.mockReturnValue(never());
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await pass(100_000);
    expect(screen.getByText(/didn't answer in time|can't be reached|Couldn.t load/)).toBeInTheDocument();
    expect(screen.queryByText(/Loading today/)).not.toBeInTheDocument();
  });

  it("revealing the answer that never comes ends with an error and lets the person press again", async () => {
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("First prompt")).toBeInTheDocument());
    revealCardAnswerMock.mockReturnValueOnce(never());
    await user.click(screen.getByRole("button", { name: "Reveal answer" }));
    await pass(SAVE_TIMEOUT_MS + 100);
    expect(screen.getByRole("alert")).toHaveTextContent(/didn't answer in time/);
    expect(screen.getByRole("button", { name: "Reveal answer" })).toBeEnabled();
  });
});
