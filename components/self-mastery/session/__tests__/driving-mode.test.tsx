import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { SpeakHandlers, SpeechBackend } from "@/lib/reader/narration";
import type { SessionCard } from "@/lib/self-mastery/session/types";

const revealCardAnswerMock = vi.fn();
vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({ revealCardAnswer: (id: string) => revealCardAnswerMock(id) }));
const enqueuePendingReviewMock = vi.fn();
vi.mock("@/lib/self-mastery/session/offline-queue", () => ({ enqueuePendingReview: (...a: unknown[]) => enqueuePendingReviewMock(...a), replayPendingReviews: vi.fn(), localStorageAdapter: {} }));

import { DrivingMode, DRIVING_DONE, DRIVING_THINK_MS, DRIVING_GAP_MS } from "../driving-mode";

const card = (id: string, prompt: string): SessionCard => ({ id, lessonId: `l-${id}`, bookId: "b", promptType: "free_recall", prompt, reason: "due", queuePosition: 0 });

/** A made-up voice: remembers what it was asked to say; the test decides when each piece ends. */
let said: { text: string; h: SpeakHandlers }[] = [];
const voice: SpeechBackend = { speak: (text, _o, h) => void said.push({ text, h }), cancel: vi.fn() };
const finishSpeaking = () => act(() => said.at(-1)!.h.onEnd());
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  said = [];
  revealCardAnswerMock.mockReset();
  enqueuePendingReviewMock.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("driving mode", () => {
  it("question, a pause to think, the answer, then the next card, hands-free; nothing is rated", async () => {
    const loadAnswer = vi.fn(async (id: string) => (id === "c1" ? "Spacing works." : "Testing works."));
    const onExit = vi.fn();
    render(<DrivingMode cards={[card("c1", "Why space reviews?"), card("c2", "Why test yourself?")]} onExit={onExit} makeBackend={() => voice} loadAnswer={loadAnswer} />);

    expect(said.map((s) => s.text)).toEqual(["Why space reviews?"]);
    expect(loadAnswer).not.toHaveBeenCalled(); // not before the question was read
    finishSpeaking();
    expect(screen.getByTestId("driving-status")).toHaveTextContent("Think of the answer");
    expect(loadAnswer).toHaveBeenCalledWith("c1");
    await advance(DRIVING_THINK_MS - 10);
    expect(said).toHaveLength(1);
    await advance(20);
    expect(said.at(-1)!.text).toBe("Answer: Spacing works.");
    finishSpeaking();
    await advance(DRIVING_GAP_MS + 5);
    expect(said.at(-1)!.text).toBe("Why test yourself?");
    expect(screen.getByTestId("driving-count")).toHaveTextContent("Card 2 of 2");

    finishSpeaking();
    await advance(DRIVING_THINK_MS + 5);
    expect(said.at(-1)!.text).toBe("Answer: Testing works.");
    finishSpeaking();
    await advance(DRIVING_GAP_MS + 5);
    expect(screen.getByTestId("driving-status")).toHaveTextContent(DRIVING_DONE);

    expect(enqueuePendingReviewMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Again|Hard|Good|Easy/ })).not.toBeInTheDocument();
    expect(onExit).not.toHaveBeenCalled();
  });

  it("Pause stops the voice and the clock; Resume reads the question again; Next skips; Stop leaves", async () => {
    const loadAnswer = vi.fn(async () => "An answer.");
    const onExit = vi.fn();
    render(<DrivingMode cards={[card("c1", "One?"), card("c2", "Two?")]} onExit={onExit} makeBackend={() => voice} loadAnswer={loadAnswer} />);
    finishSpeaking();
    fireEvent.click(screen.getByRole("button", { name: /Pause/ }));
    expect(voice.cancel).toHaveBeenCalled();
    await advance(DRIVING_THINK_MS * 3);
    expect(said).toHaveLength(1); // no answer read while paused
    fireEvent.click(screen.getByRole("button", { name: /Resume/ }));
    expect(said.at(-1)!.text).toBe("One?");
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(said.at(-1)!.text).toBe("Two?");
    fireEvent.click(screen.getByRole("button", { name: /Stop/ }));
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("an answer that can't be loaded is said, and the drive goes on", async () => {
    render(<DrivingMode cards={[card("c1", "One?"), card("c2", "Two?")]} onExit={vi.fn()} makeBackend={() => voice} loadAnswer={async () => null} />);
    finishSpeaking();
    await advance(DRIVING_THINK_MS + 5);
    expect(said.at(-1)!.text).toMatch(/couldn't be loaded/);
    finishSpeaking();
    await advance(DRIVING_GAP_MS + 5);
    expect(said.at(-1)!.text).toBe("Two?");
  });

  it("says so when the browser can't read aloud", () => {
    render(<DrivingMode cards={[card("c1", "One?")]} onExit={vi.fn()} makeBackend={() => null} loadAnswer={async () => "x"} />);
    expect(screen.getByRole("status")).toHaveTextContent(/can't read aloud/);
  });
});
