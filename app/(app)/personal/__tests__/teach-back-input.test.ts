import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

// What the browser sends to the "Explain it back" actions is not trusted: a value that is not text cannot crash an action, and every text is bounded.
const LESSON = "44444444-4444-4444-8444-444444444444";
const GOOD = "Spaced repetition works because forgetting is gradual and each review resets the curve.";

const fromMock = vi.fn();
const requireUserMock = vi.fn(async () => ({ supabase: { from: fromMock } as unknown as SupabaseClient, userId: "user-1" }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUserMock(), getProfile: async () => ({ timezone: "UTC" }) }));
const evaluateMock = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ status: "evaluated", followUpQuestions: [], gapFeedback: "g" }));
const fetchLessonMock = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ title: "T" }));
vi.mock("@/lib/self-mastery/teach-back", () => ({
  evaluateTeachBack: (...a: unknown[]) => evaluateMock(...a),
  fetchTeachableLesson: (...a: unknown[]) => fetchLessonMock(...a),
}));
const routeMock = vi.fn(async (..._a: unknown[]): Promise<string> => "inline");
vi.mock("@/lib/agent-jobs/route", () => ({ routeAiRequest: (...a: unknown[]) => routeMock(...a) }));
const enqueueMock = vi.fn(async (..._a: unknown[]) => "job-1");
vi.mock("@/lib/agent-jobs/core", () => ({ enqueueAgentJobCore: (...a: unknown[]) => enqueueMock(...a) }));
const stateMock = vi.fn(async (..._a: unknown[]) => ({ notes: [], pending: false }));
const markSeenMock = vi.fn(async (..._a: unknown[]) => {});
vi.mock("@/lib/self-mastery/feedback-notes", () => ({
  getFeedbackState: (...a: unknown[]) => stateMock(...a),
  markFeedbackNotesSeen: (...a: unknown[]) => markSeenMock(...a),
}));
vi.mock("@/lib/self-mastery/session/build-session", () => ({ recordTeachBackUsage: vi.fn(async () => {}) }));

const { getTeachableLessons, submitTeachBack, getLessonFeedbackState, markLessonFeedbackSeen } = await import("../teach-back-actions");

beforeEach(() => {
  for (const m of [fromMock, requireUserMock, evaluateMock, fetchLessonMock, routeMock, enqueueMock, stateMock, markSeenMock]) m.mockClear();
  routeMock.mockResolvedValue("inline");
});

describe("submitTeachBack: bad values and long text", () => {
  it("a signed-out caller is refused before the text is looked at", async () => {
    requireUserMock.mockRejectedValueOnce(new Error("Not authenticated"));
    await expect(submitTeachBack(LESSON, "x")).rejects.toThrow("Not authenticated");
    requireUserMock.mockRejectedValueOnce(new Error("Not authenticated"));
    await expect(submitTeachBack(LESSON, 42 as never)).rejects.toThrow("Not authenticated");
    expect(evaluateMock).not.toHaveBeenCalled();
  });

  it("an explanation that is not text (a number, an object, null) is too short, not a crash", async () => {
    for (const bad of [42, { a: 1 }, null, undefined, ["a long enough text in a list"]]) {
      expect(await submitTeachBack(LESSON, bad as never)).toEqual({ outcome: "too_short" });
    }
    expect(evaluateMock).not.toHaveBeenCalled();
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("a lesson id that is not an id reads as no lesson to grade against, and nothing is evaluated or queued", async () => {
    for (const bad of [42, {}, null, undefined, "", "x".repeat(65)]) {
      expect(await submitTeachBack(bad as never, GOOD)).toEqual({ outcome: "parse_failed" });
    }
    routeMock.mockResolvedValue("queue");
    expect(await submitTeachBack(42 as never, GOOD)).toEqual({ outcome: "parse_failed" });
    expect(evaluateMock).not.toHaveBeenCalled();
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("a very long explanation is cut to 4000 characters before the in-app evaluation", async () => {
    await submitTeachBack(LESSON, "z".repeat(100_000));
    expect((evaluateMock.mock.calls[0]![3] as string).length).toBe(4000);
  });

  it("a very long explanation is cut to 4000 characters in the queued job too", async () => {
    routeMock.mockResolvedValue("queue");
    await submitTeachBack(LESSON, "z".repeat(100_000));
    expect((enqueueMock.mock.calls[0]![1] as { input: { explanation: string } }).input.explanation).toHaveLength(4000);
  });
});

describe("the other teach-back actions take only ids", () => {
  it("getTeachableLessons: a book id that is not an id gives an empty list and no database call", async () => {
    for (const bad of [42, {}, null, undefined, "", "x".repeat(65)]) expect(await getTeachableLessons(bad as never)).toEqual([]);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("getLessonFeedbackState: a bad id is an empty state, no lookup", async () => {
    expect(await getLessonFeedbackState(42 as never)).toEqual({ notes: [], pending: false });
    expect(stateMock).not.toHaveBeenCalled();
    await getLessonFeedbackState(LESSON);
    expect(stateMock).toHaveBeenCalledWith(expect.anything(), "user-1", { subjectType: "lesson", subjectId: LESSON });
  });

  it("markLessonFeedbackSeen: not a list is empty, entries that are not ids are dropped, at most 10 are marked", async () => {
    await markLessonFeedbackSeen("nope" as never);
    await markLessonFeedbackSeen([LESSON, 7, null, "y".repeat(65), ...Array.from({ length: 20 }, (_, i) => `n${i}`)] as never);
    expect(markSeenMock.mock.calls[0]![1]).toEqual([]);
    const ids = markSeenMock.mock.calls[1]![1] as string[];
    expect(ids).toHaveLength(10);
    expect(ids[0]).toBe(LESSON);
  });
});
