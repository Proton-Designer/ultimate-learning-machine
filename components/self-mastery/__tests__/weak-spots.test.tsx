import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WeakSpot } from "@/lib/self-mastery/weak-spots/store";
import { ANSWERED_ELSEWHERE } from "../session/retrieval-session-overlay";
import { DRILL_WORDS, FAILED_WORDS, RULE_WORDS, WAITING_WORDS, WeakSpotsFailed, WeakSpotsView } from "../weak-spots-view";

const loadDrill = vi.fn();
const loadToday = vi.fn();
const fetchState = vi.fn();
const enqueue = vi.fn();
const finish = vi.fn();
const refresh = vi.fn();
vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({
  loadDrillSession: () => loadDrill(),
  loadTodaysSession: () => loadToday(),
  revealCardAnswer: async () => "The answer.",
  revealLessonContext: async () => ({ mechanism: null, actionTemplate: null }),
  fetchCurrentCardState: (id: string) => fetchState(id),
  finishSession: (id: string) => finish(id),
  logSelfExplanation: async () => {},
  revalidateAfterReview: async () => {},
}));
vi.mock("@/app/(app)/personal/answer-feedback-actions", () => ({ getAnswerFeedback: async () => null, getCardFeedbackState: async () => ({ notes: [], pending: false }), markCardFeedbackSeen: async () => {} }));
vi.mock("@/lib/self-mastery/session/offline-queue", () => ({ enqueuePendingReview: (_s: unknown, item: unknown) => enqueue(item), replayPendingReviews: async () => ({ succeeded: [], failures: [] }), localStorageAdapter: {} }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/shell/page-header", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));

const spot = (n: number, over: Partial<WeakSpot> = {}): WeakSpot => ({ lessonId: `l${n}`, title: `Idea ${n}`, bookId: "b1", bookTitle: "Pricing", misses: 2, sureMiss: false, lastSureMissAt: null, lastMissAt: "2026-12-01T00:00:00Z", missedCardId: `c${n}`, wellSinceMiss: false, ...over });
const card = (n: number, repsAtLoad: number) => ({ id: `c${n}`, lessonId: `l${n}`, bookId: "b1", promptType: "free_recall" as const, prompt: `Question ${n}?`, reason: "due" as const, queuePosition: n, repsAtLoad });
const drillSession = (cards: ReturnType<typeof card>[]) => ({
  session: { id: "s1", userId: "u1", localDate: "2026-12-03", startedAt: "2026-12-03T10:00:00Z", endedAt: null, cardsReviewed: 0, newCardsIntroduced: 0 },
  plan: { warmUp: [], due: cards, fresh: [], closer: null },
  settings: { sessionTargetMinutes: 8, dailyNewLimit: 5, aiGradingEnabled: false, desiredRetention: 0.9 },
  fsrsWeights: null,
  overflowDueCount: 0,
});
const state = (reps: number) => ({ stability: 5, difficulty: 5, dueAt: "2026-12-09T00:00:00Z", reps, lapses: 1, state: "review", lastReviewAt: "2026-12-01T00:00:00Z", learningSteps: 0 });
const press = async (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const online = (v: boolean) => {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => v });
  act(() => void window.dispatchEvent(new Event(v ? "online" : "offline")));
};

beforeEach(() => {
  for (const f of [loadDrill, loadToday, fetchState, enqueue, finish, refresh]) f.mockReset();
  finish.mockReturnValue(new Promise(() => {}));
});
afterEach(() => online(true));

describe("the weak spots page", () => {
  it("says the rule, why each idea is there, what a drill does, and how many cards it asks (never more than ten)", () => {
    render(<WeakSpotsView spots={[spot(1), spot(2, { misses: 1, sureMiss: true }), spot(3, { misses: 3, sureMiss: true, wellSinceMiss: true })]} />);
    expect(screen.getByTestId("weak-rule")).toHaveTextContent("when you pressed Again on it 2 times in its last 5 answers, or once after saying you were sure. It leaves when you answer it Good or Easy on a later day.");
    expect(screen.getByTestId("weak-rule").textContent).toBe(RULE_WORDS);
    expect(screen.getByTestId("weak-count")).toHaveTextContent("3 ideas, 2 of them missed after you were sure");
    const rows = screen.getAllByTestId("weak-spot");
    expect(rows[0]).toHaveTextContent("Missed 2 times in the last 5 answers.");
    expect(rows[1]).toHaveTextContent("Missed once in the last 5 answers, after you said you were sure.");
    expect(rows[2]).toHaveTextContent("Missed 3 times in the last 5 answers, at least once after you said you were sure.");
    expect(rows[2]).toHaveTextContent(WAITING_WORDS);
    expect(rows[0]).not.toHaveTextContent(WAITING_WORDS);
    expect(screen.getByText(DRILL_WORDS)).toBeVisible();
    expect(screen.getByRole("button", { name: "Drill these (3 cards)" })).toBeEnabled();
    expect(screen.getAllByRole("link", { name: "Pricing" })[0]).toHaveAttribute("href", "/library/b1#lesson-l1");
  });

  it("twelve weak ideas: a drill of ten", () => {
    render(<WeakSpotsView spots={Array.from({ length: 12 }, (_, i) => spot(i))} />);
    expect(screen.getByRole("button", { name: "Drill these (10 cards)" })).toBeVisible();
  });

  it("none, and a failed read, say different things; neither offers a drill", () => {
    const r = render(<WeakSpotsView spots={[]} />);
    expect(screen.getByTestId("weak-none")).toHaveTextContent("No weak spots");
    expect(screen.queryByRole("button", { name: /Drill/ })).toBeNull();
    r.unmount();
    render(<WeakSpotsFailed />);
    expect(screen.getByRole("alert").textContent).toBe(FAILED_WORDS);
    expect(screen.queryByTestId("weak-none")).toBeNull();
  });

  it("offline: the button is off and says why", () => {
    render(<WeakSpotsView spots={[spot(1)]} />);
    online(false);
    expect(screen.getByRole("button", { name: "Drill these (1 card)" })).toBeDisabled();
    expect(screen.getByText("You are offline. Starting a drill needs a connection.")).toBeVisible();
  });
});

describe("a drill", () => {
  const open = async () => {
    render(<WeakSpotsView spots={[spot(1), spot(2)]} />);
    await press(/Drill these/);
  };
  const answer = async (n: number) => {
    await screen.findByText(`Question ${n}?`);
    await press("Reveal answer");
    await act(async () => void fireEvent.click(await screen.findByRole("button", { name: /^Good/ })));
  };

  it("loads the weak spots, never today's queue, and answers are queued like any review", async () => {
    loadDrill.mockResolvedValue(drillSession([card(1, 3), card(2, 4)]));
    fetchState.mockImplementation(async (id: string) => state(id === "c1" ? 3 : 4));
    await open();
    // a drill's card need not be due, so it is never called that
    await screen.findByText("Question 1?");
    expect(screen.getByText("Weak spot")).toBeVisible();
    expect(screen.queryByText("Due")).toBeNull();
    await answer(1);
    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    expect(enqueue.mock.calls[0]![0]).toMatchObject({ cardId: "c1", rating: 3, nextState: { reps: 4 } });
    expect(loadToday).not.toHaveBeenCalled();
  });

  it("a card answered somewhere else since the drill was made: nothing saved for it, said so, and the drill goes on", async () => {
    loadDrill.mockResolvedValue(drillSession([card(1, 3), card(2, 4)]));
    fetchState.mockImplementation(async (id: string) => state(id === "c1" ? 4 : 4));
    await open();
    await answer(1);
    expect(await screen.findByText(ANSWERED_ELSEWHERE)).toBeVisible();
    expect(enqueue).not.toHaveBeenCalled();
    await answer(2);
    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(1));
    expect(enqueue.mock.calls[0]![0]).toMatchObject({ cardId: "c2" });
  });

  it("nothing left to drill, and a failed load, say so in a drill's words", async () => {
    loadDrill.mockResolvedValue(drillSession([]));
    await open();
    expect(await screen.findByText("No weak spots to drill right now.")).toBeVisible();
    await press("Close");
    expect(refresh).toHaveBeenCalled();
    loadDrill.mockRejectedValue(new Error("x"));
    await press(/Drill these/);
    expect(await screen.findByText("Couldn't load your weak spots. Check your connection and try again.")).toBeVisible();
  });
});
