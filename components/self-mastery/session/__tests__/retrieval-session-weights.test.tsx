import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { default_w } from "ts-fsrs";
import { RetrievalSessionOverlay } from "../retrieval-session-overlay";
import { submitCardReview } from "@/lib/self-mastery/session/build-session";
import type { DbCardState, NextStateForRpc } from "@/lib/self-mastery/fsrs-scheduler";
import type { BuiltSession } from "@/lib/self-mastery/session/types";

/**
 * The review screen works out a card's next date with the SAME numbers as the server: the person's fitted weights (which come with the session) and their
 * desired retention. Each case compares what the screen keeps for sending with what the server's own grading (submitCardReview) would save for the same
 * card at the same moment. Real scheduler on both sides.
 */

const loadTodaysSessionMock = vi.fn();
const fetchCurrentCardStateMock = vi.fn();
vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({
  loadTodaysSession: () => loadTodaysSessionMock(),
  revealCardAnswer: async () => "The answer.",
  revealLessonContext: async () => ({ mechanism: null, actionTemplate: null }),
  fetchCurrentCardState: (id: string) => fetchCurrentCardStateMock(id),
  finishSession: () => new Promise(() => {}),
  logSelfExplanation: async () => {},
  revalidateAfterReview: async () => {},
}));
vi.mock("@/app/(app)/personal/answer-feedback-actions", () => ({ getAnswerFeedback: async () => null, getCardFeedbackState: async () => ({ notes: [], pending: false }), markCardFeedbackSeen: async () => {} }));
const kept: { nextState: NextStateForRpc }[] = [];
vi.mock("@/lib/self-mastery/session/offline-queue", () => ({
  enqueuePendingReview: async (_s: unknown, item: { nextState: NextStateForRpc }) => void kept.push(item),
  replayPendingReviews: async () => ({ succeeded: ["q"], failures: [] }),
  localStorageAdapter: {},
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

const NOW = new Date("2026-12-03T12:00:00.000Z");
const STATE: DbCardState = { stability: 5, difficulty: 5, dueAt: "2026-12-02T12:00:00.000Z", reps: 2, lapses: 0, state: "review", lastReviewAt: "2026-11-30T12:00:00.000Z", learningSteps: 0 };
const TUNED = default_w.map((w, i) => (i === 2 ? w * 2 : i === 8 ? w + 0.4 : w));
const RETENTION = 0.85;
const RATINGS = [
  ["Again", 1],
  ["Hard", 2],
  ["Good", 3],
  ["Easy", 4],
] as const;

/** What the server saves for this card, rating and moment: its own grading function, with the weights it reads from the person's row. */
async function server(rating: 1 | 2 | 3 | 4, weights: readonly number[] | null, desiredRetention = RETENTION): Promise<NextStateForRpc> {
  let saved: NextStateForRpc | null = null;
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: weights ? { weights } : null, error: null }) }) }) }),
    rpc: async (_name: string, args: { p_next_state: NextStateForRpc }) => {
      saved = args.p_next_state;
      return { data: { id: "r1" }, error: null };
    },
  } as unknown as Parameters<typeof submitCardReview>[0];
  await submitCardReview(client, { desiredRetention, userId: "u1", currentState: STATE, cardId: "c1", sessionId: "s1", rating, elapsedMs: 1, answeredText: "", aiFeedback: null, aiSuggestedRating: null, confidence: null, now: NOW });
  return saved!;
}

async function screenKeeps(label: string, fsrsWeights: number[] | null): Promise<NextStateForRpc> {
  const built: BuiltSession = {
    session: { id: "s1", userId: "u1", localDate: "2026-12-03", startedAt: NOW.toISOString(), endedAt: null, cardsReviewed: 0, newCardsIntroduced: 0 },
    plan: { warmUp: [], due: [{ id: "c1", lessonId: "l1", bookId: "b1", promptType: "free_recall", prompt: "The question?", reason: "due", queuePosition: 0 }], fresh: [], closer: null },
    settings: { sessionTargetMinutes: 8, dailyNewLimit: 5, aiGradingEnabled: false, desiredRetention: RETENTION },
    fsrsWeights,
    overflowDueCount: 0,
  };
  loadTodaysSessionMock.mockResolvedValue(built);
  const user = userEvent.setup();
  render(<RetrievalSessionOverlay open onClose={vi.fn()} />);
  await screen.findByText("The question?");
  await user.click(screen.getByRole("button", { name: "Reveal answer" }));
  await user.click(await screen.findByRole("button", { name: new RegExp(`^${label}`) }));
  await waitFor(() => expect(kept).toHaveLength(1));
  return kept[0]!.nextState;
}

beforeEach(() => {
  // only the clock is made up: both sides then work out the dates for the very same moment
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  kept.length = 0;
  fetchCurrentCardStateMock.mockReset();
  fetchCurrentCardStateMock.mockResolvedValue(STATE);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the review screen schedules with the server's numbers", () => {
  it.each(RATINGS)("%s, with fitted weights and the person's retention", async (label, rating) => {
    expect(await screenKeeps(label, [...TUNED])).toEqual(await server(rating, TUNED));
  });

  it.each(RATINGS)("%s, without fitted weights", async (label, rating) => {
    expect(await screenKeeps(label, null)).toEqual(await server(rating, null));
  });

  it("these weights and this retention each change the numbers, so the comparisons can tell them apart", async () => {
    const tuned = await server(3, TUNED);
    expect(tuned.stability).not.toBeCloseTo((await server(3, null)).stability!, 1);
    expect(tuned.due_at).not.toBe((await server(3, TUNED, 0.9)).due_at);
  });
});
