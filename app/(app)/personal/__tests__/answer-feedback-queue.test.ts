import { describe, expect, it, vi, beforeEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const eqCalls: unknown[][] = [];
function cardClient(card: { prompt: string; answer: string } | null) {
  const chain: Record<string, unknown> = {};
  chain.select = vi.fn(() => chain);
  chain.eq = vi.fn((...args: unknown[]) => {
    eqCalls.push(args);
    return chain;
  });
  chain.maybeSingle = vi.fn(async () => ({ data: card, error: null }));
  return { from: vi.fn(() => chain) } as unknown as SupabaseClient;
}
let client = cardClient({ prompt: "What is X?", answer: "Y" });
let signedOut = false;
vi.mock("@/lib/supabase/auth", () => ({
  requireUser: async () => {
    if (signedOut) throw new Error("Not authenticated");
    return { supabase: client, userId: "user-1" };
  },
}));
const gatewayMock = vi.fn();
vi.mock("@/lib/ai/gateway", () => ({ gatewayChat: (...a: unknown[]) => gatewayMock(...a) }));
const routeMock = vi.fn(async (..._a: unknown[]): Promise<string> => "queue");
vi.mock("@/lib/agent-jobs/route", () => ({ routeAiRequest: (...a: unknown[]) => routeMock(...a) }));
const enqueueMock = vi.fn(async (..._a: unknown[]) => "job-1");
vi.mock("@/lib/agent-jobs/core", () => ({ enqueueAgentJobCore: (...a: unknown[]) => enqueueMock(...a) }));
const stateMock = vi.fn();
const markSeenMock = vi.fn(async (..._a: unknown[]) => {});
vi.mock("@/lib/self-mastery/feedback-notes", () => ({
  getFeedbackState: (...a: unknown[]) => stateMock(...a),
  markFeedbackNotesSeen: (...a: unknown[]) => markSeenMock(...a),
}));

const { getAnswerFeedback, getCardFeedbackState, markCardFeedbackSeen } = await import("../answer-feedback-actions");
const CARD = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  signedOut = false;
  stateMock.mockReset();
  markSeenMock.mockClear();
  eqCalls.length = 0;
  client = cardClient({ prompt: "What is X?", answer: "Y" });
  routeMock.mockReset().mockResolvedValue("queue");
  enqueueMock.mockClear();
  gatewayMock.mockReset();
});

describe("getAnswerFeedback — no key, connected agent (feedback later)", () => {
  it("saves the attempt as a job on the card, with the question and the correct answer for the agent, and never calls the model", async () => {
    expect(await getAnswerFeedback(CARD, "  my attempt ")).toEqual({ queued: true });
    expect(enqueueMock).toHaveBeenCalledWith(expect.anything(), {
      kind: "self_mastery.answer_feedback",
      subjectId: CARD,
      input: { prompt: "What is X?", answer: "Y", attempt: "my attempt" },
    });
    expect(gatewayMock).not.toHaveBeenCalled();
  });

  it("a blank attempt is nothing to compare: no job, no model call", async () => {
    expect(await getAnswerFeedback(CARD, "   ")).toBeNull();
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("a card that is not the caller's (RLS returns no row) queues nothing", async () => {
    client = cardClient(null);
    expect(await getAnswerFeedback(CARD, "attempt")).toBeNull();
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("a full queue is the normal 'no feedback' answer (null), never an error that could gate the session", async () => {
    enqueueMock.mockRejectedValueOnce(new Error("too many jobs"));
    expect(await getAnswerFeedback(CARD, "attempt")).toBeNull();
  });

  it("with a key the answer comes from the model exactly as before and nothing is queued", async () => {
    routeMock.mockResolvedValue("inline");
    gatewayMock.mockResolvedValue({ ok: true, content: "You got it.\nRATING: 4" });
    expect(await getAnswerFeedback(CARD, "attempt")).toEqual({ feedback: "You got it.", suggestedRating: 4 });
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("the attempt is capped so a queued job stays small", async () => {
    await getAnswerFeedback(CARD, "a".repeat(5000));
    expect((enqueueMock.mock.calls[0]![1] as { input: { attempt: string } }).input.attempt).toHaveLength(2000);
  });
});

describe("getCardFeedbackState", () => {
  it("asks for the caller's notes on that card only", async () => {
    stateMock.mockResolvedValue({ notes: [], pending: true });
    expect(await getCardFeedbackState(CARD)).toEqual({ notes: [], pending: true });
    expect(stateMock).toHaveBeenCalledWith(expect.anything(), "user-1", { subjectType: "card", subjectId: CARD });
  });
});

describe("getAnswerFeedback — with a key", () => {
  beforeEach(() => routeMock.mockResolvedValue("inline"));

  it("looks the card up by id AND by the caller's own user id", async () => {
    gatewayMock.mockResolvedValue({ ok: true, content: "Fine.\nRATING: 3" });
    await getAnswerFeedback(CARD, "attempt");
    expect(eqCalls).toContainEqual(["id", CARD]);
    expect(eqCalls).toContainEqual(["user_id", "user-1"]);
  });

  it("a refused or failed model call (no key, spend limit reached, provider down) is null, never an error", async () => {
    gatewayMock.mockResolvedValue({ ok: false, message: "You've reached your AI budget for 2026-12.", monthlyCapBlocked: true });
    expect(await getAnswerFeedback(CARD, "attempt")).toBeNull();
    gatewayMock.mockResolvedValue({ ok: false, message: "no key" });
    expect(await getAnswerFeedback(CARD, "attempt")).toBeNull();
    gatewayMock.mockResolvedValue({ ok: true, content: "" });
    expect(await getAnswerFeedback(CARD, "attempt")).toBeNull();
  });

  it("sends the correct answer to the model only through the gateway, as the answer_feedback feature", async () => {
    gatewayMock.mockResolvedValue({ ok: true, content: "Fine." });
    await getAnswerFeedback(CARD, "attempt");
    expect(gatewayMock).toHaveBeenCalledTimes(1);
    expect(gatewayMock.mock.calls[0]![2]).toBe("answer_feedback");
  });
});

describe("getAnswerFeedback: who is asking comes first, and what is sent is bounded", () => {
  it("a signed-out caller is refused even with a blank answer, and nothing is looked up, queued or sent", async () => {
    signedOut = true;
    await expect(getAnswerFeedback(CARD, "")).rejects.toThrow("Not authenticated");
    await expect(getAnswerFeedback(CARD, "   ")).rejects.toThrow("Not authenticated");
    await expect(getAnswerFeedback(CARD, "an answer")).rejects.toThrow("Not authenticated");
    expect(eqCalls).toEqual([]);
    expect(enqueueMock).not.toHaveBeenCalled();
    expect(gatewayMock).not.toHaveBeenCalled();
  });

  it("a very long answer is cut to 2000 characters in the AI call", async () => {
    routeMock.mockResolvedValue("inline");
    gatewayMock.mockResolvedValue({ ok: true, content: "Fine.\nRATING: 3" });
    await getAnswerFeedback(CARD, "b".repeat(50_000));
    const messages = gatewayMock.mock.calls[0]![3] as { role: string; content: string }[];
    const user = messages.find((m) => m.role === "user")!.content;
    const attempt = user.slice(user.indexOf("Learner's attempt: ") + "Learner's attempt: ".length);
    expect(attempt).toBe("b".repeat(2000));
  });

  it("a value that is not text (a number, an object, null) cannot crash it: no feedback, no call", async () => {
    routeMock.mockResolvedValue("inline");
    for (const bad of [42, { a: 1 }, null, undefined, ["x"]]) {
      expect(await getAnswerFeedback(CARD, bad as never)).toBeNull();
    }
    for (const bad of [42, {}, null, undefined, "x".repeat(65)]) {
      expect(await getAnswerFeedback(bad as never, "an answer")).toBeNull();
    }
    expect(gatewayMock).not.toHaveBeenCalled();
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("the card state and the 'seen' marks take only ids: a bad value is empty, not a crash; at most 10 ids are marked", async () => {
    expect(await getCardFeedbackState(42 as never)).toEqual({ notes: [], pending: false });
    expect(stateMock).not.toHaveBeenCalled();
    await markCardFeedbackSeen("not a list" as never);
    await markCardFeedbackSeen(null as never);
    expect(markSeenMock).toHaveBeenNthCalledWith(1, expect.anything(), []);
    expect(markSeenMock).toHaveBeenNthCalledWith(2, expect.anything(), []);
    await markCardFeedbackSeen([CARD, 5, { x: 1 }, "y".repeat(65), ...Array.from({ length: 20 }, (_, i) => `note-${i}`)] as never);
    const ids = markSeenMock.mock.calls[2]![1] as string[];
    expect(ids).toHaveLength(10);
    expect(ids[0]).toBe(CARD);
    expect(ids.every((id) => typeof id === "string" && id.length <= 64)).toBe(true);
  });
});
