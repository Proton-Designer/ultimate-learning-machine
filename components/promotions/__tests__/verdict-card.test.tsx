import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CheckInList, VerdictCard } from "../verdict-card";
import type { DuePromotion } from "@/lib/promotions/types";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const recordVerdictMock = vi.fn(async (..._a: unknown[]): Promise<{ ok: true } | { ok: false; message: string }> => ({ ok: true }));
vi.mock("@/app/(app)/personal/promotion-actions", () => ({ recordVerdict: (...a: unknown[]) => recordVerdictMock(...a), promoteLesson: vi.fn() }));

const P1 = "33333333-3333-4333-8333-333333333333";
const P2 = "44444444-4444-4444-8444-444444444444";
const due = (id: string, over: Partial<DuePromotion> = {}): DuePromotion => ({ id, lessonId: "l1", lessonTitle: "Spacing", acceptedText: "Review a card after lunch", startedLabel: "Tuesday, December 1", timesDeferred: 0, answered: 0, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  recordVerdictMock.mockResolvedValue({ ok: true });
});

describe("CheckInList", () => {
  it("shows NOTHING when nothing is due", () => {
    const { container } = render(<CheckInList promotions={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("says how many, in plain words, and shows one card each", () => {
    const { rerender } = render(<CheckInList promotions={[due(P1)]} />);
    expect(screen.getByRole("heading", { name: "One thing you tried is ready for a check-in" })).toBeInTheDocument();
    rerender(<CheckInList promotions={[due(P1), due(P2, { lessonTitle: "Chunking" })]} />);
    expect(screen.getByRole("heading", { name: "2 things you tried are ready for a check-in" })).toBeInTheDocument();
    expect(screen.getAllByTestId("verdict-card")).toHaveLength(2);
  });
});

describe("VerdictCard", () => {
  it("shows what was chosen, from which lesson, when it started, and that final answers can't be changed", () => {
    render(<VerdictCard promotion={due(P1)} />);
    const card = screen.getByTestId("verdict-card");
    expect(card).toHaveTextContent("Review a card after lunch");
    expect(card).toHaveTextContent("Spacing");
    expect(card).toHaveTextContent("started Tuesday, December 1");
    expect(card).toHaveTextContent("can’t be changed afterwards");
    expect(card).not.toHaveTextContent(/area|thirty|30 days|month/i);
  });

  it("'I do this now' saves the answer for THIS promotion and refreshes the page", async () => {
    const user = userEvent.setup();
    render(<VerdictCard promotion={due(P1)} />);
    await user.click(screen.getByTestId("verdict-adopted"));
    await waitFor(() => expect(recordVerdictMock).toHaveBeenCalledWith({ promotionId: P1, verdict: "adopted", reason: "", answered: 0 }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it("'Still testing' saves too, without asking for a reason", async () => {
    const user = userEvent.setup();
    render(<VerdictCard promotion={due(P1)} />);
    await user.click(screen.getByTestId("verdict-still-testing"));
    await waitFor(() => expect(recordVerdictMock).toHaveBeenCalledWith({ promotionId: P1, verdict: "still_testing", reason: "", answered: 0 }));
    // the place to say what happened is there, and nothing asks for it
    expect(screen.getByLabelText("What happened? (optional)")).not.toBeRequired();
    expect(screen.queryByLabelText("What didn’t work?")).not.toBeInTheDocument();
  });

  it.each(["verdict-adopted", "verdict-still-testing", "verdict-abandoned"])("what happened can be written with every answer and goes with it, at once: %s", async (button) => {
    const user = userEvent.setup();
    render(<VerdictCard promotion={due(P1, { answered: 2, timesDeferred: 2 })} />);
    await user.type(screen.getByLabelText("What happened? (optional)"), "Twice at lunch");
    await user.click(screen.getByTestId(button));
    const verdict = button.slice("verdict-".length).replace("-", "_");
    await waitFor(() => expect(recordVerdictMock.mock.calls).toEqual([[{ promotionId: P1, verdict, reason: "Twice at lunch", answered: 2 }]]));
  });

  it("only spaces are not something that didn't work: it is still asked for, and the cursor goes there", async () => {
    const user = userEvent.setup();
    render(<VerdictCard promotion={due(P1)} />);
    await user.type(screen.getByLabelText("What happened? (optional)"), "   ");
    await user.click(screen.getByTestId("verdict-abandoned"));
    expect(recordVerdictMock).not.toHaveBeenCalled();
    expect(screen.getByLabelText("What didn’t work?")).toHaveFocus();
    expect(screen.getByText(/needs this/)).toBeInTheDocument();
    expect(screen.getByTestId("verdict-abandoned")).toHaveTextContent("Save: it didn't stick");
  });

  it("'Didn't stick' asks what didn't work FIRST and saves only on the second click", async () => {
    const user = userEvent.setup();
    render(<VerdictCard promotion={due(P1)} />);
    await user.click(screen.getByTestId("verdict-abandoned"));
    expect(recordVerdictMock).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("What didn’t work?"), "Too slow for lunch");
    await user.click(screen.getByTestId("verdict-abandoned"));
    await waitFor(() => expect(recordVerdictMock).toHaveBeenCalledWith({ promotionId: P1, verdict: "abandoned", reason: "Too slow for lunch", answered: 0 }));
  });

  it("A FAILED SAVE says so and keeps the reason that was typed", async () => {
    const user = userEvent.setup();
    recordVerdictMock.mockResolvedValue({ ok: false, message: "Something went wrong. Nothing was saved. Please try again." });
    render(<VerdictCard promotion={due(P1)} />);
    await user.click(screen.getByTestId("verdict-abandoned"));
    await user.type(screen.getByLabelText("What didn’t work?"), "Too slow for lunch");
    await user.click(screen.getByTestId("verdict-abandoned"));
    expect(await screen.findByTestId("verdict-error")).toHaveTextContent("Nothing was saved");
    expect(screen.getByLabelText("What didn’t work?")).toHaveValue("Too slow for lunch");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("when the call itself fails (network), the card says nothing was saved and keeps the reason", async () => {
    const user = userEvent.setup();
    recordVerdictMock.mockRejectedValue(new Error("network"));
    render(<VerdictCard promotion={due(P1)} />);
    await user.click(screen.getByTestId("verdict-abandoned"));
    await user.type(screen.getByLabelText("What didn’t work?"), "reason");
    await user.click(screen.getByTestId("verdict-abandoned"));
    expect(await screen.findByTestId("verdict-error")).toHaveTextContent("That didn't go through. Nothing was saved");
    expect(screen.getByLabelText("What didn’t work?")).toHaveValue("reason");
  });

  it("AN ANSWER THAT IS ALREADY SAVED (second tab) is said plainly: it can't be changed", async () => {
    const user = userEvent.setup();
    recordVerdictMock.mockResolvedValue({ ok: false, message: "You already gave this one its final answer. An answer is saved once and can't be changed." });
    render(<VerdictCard promotion={due(P1)} />);
    await user.click(screen.getByTestId("verdict-adopted"));
    expect(await screen.findByTestId("verdict-error")).toHaveTextContent("saved once and can't be changed");
  });

  it("says how many times 'still testing' was already said", () => {
    const { rerender } = render(<VerdictCard promotion={due(P1, { timesDeferred: 1 })} />);
    expect(screen.getByTestId("verdict-deferred-count")).toHaveTextContent("once");
    rerender(<VerdictCard promotion={due(P1, { timesDeferred: 3 })} />);
    expect(screen.getByTestId("verdict-deferred-count")).toHaveTextContent("3 times");
  });

  it("LATE ANSWERS: the late failure of card A never shows on card B", async () => {
    const user = userEvent.setup();
    let resolveA!: (v: { ok: false; message: string }) => void;
    recordVerdictMock.mockImplementation((input: unknown) =>
      (input as { promotionId: string }).promotionId === P1 ? new Promise((r) => { resolveA = r as typeof resolveA; }) : Promise.resolve({ ok: true as const }),
    );
    render(<CheckInList promotions={[due(P1, { lessonTitle: "Lesson A" }), due(P2, { lessonTitle: "Lesson B" })]} />);
    const [cardA, cardB] = screen.getAllByTestId("verdict-card");
    await user.click(cardA!.querySelector('[data-testid="verdict-adopted"]') as HTMLElement);
    resolveA({ ok: false, message: "Message for A only" });
    await waitFor(() => expect(cardA).toHaveTextContent("Message for A only"));
    expect(cardB).not.toHaveTextContent("Message for A only");
  });

  describe("the promotion changes while a save is running", () => {
    it("the reply for promotion A does not touch promotion B on screen now: no message, no leftover reason; the page is still refreshed after a success", async () => {
      const user = userEvent.setup();
      let resolveA!: (v: { ok: boolean; message?: string }) => void;
      recordVerdictMock.mockImplementation(() => new Promise((r) => { resolveA = r as typeof resolveA; }));
      const { rerender } = render(<VerdictCard promotion={due(P1, { lessonTitle: "Lesson A" })} />);
      await user.click(screen.getByTestId("verdict-abandoned"));
      await user.type(screen.getByLabelText("What didn’t work?"), "reason for A");
      await user.click(screen.getByTestId("verdict-abandoned")); // A is saving
      rerender(<VerdictCard promotion={due(P2, { lessonTitle: "Lesson B" })} />);
      expect(screen.queryByLabelText("What didn’t work?")).not.toBeInTheDocument(); // B starts clean
      resolveA({ ok: false, message: "Message for A only" });
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByText("Message for A only")).not.toBeInTheDocument();
      expect(refresh).not.toHaveBeenCalled();
    });

    it("a late success for A refreshes the page but leaves B's card as it is", async () => {
      const user = userEvent.setup();
      let resolveA!: (v: { ok: true }) => void;
      recordVerdictMock.mockImplementation(() => new Promise((r) => { resolveA = r as typeof resolveA; }));
      const { rerender } = render(<VerdictCard promotion={due(P1, { lessonTitle: "Lesson A" })} />);
      await user.click(screen.getByTestId("verdict-adopted"));
      rerender(<VerdictCard promotion={due(P2, { lessonTitle: "Lesson B" })} />);
      await user.click(screen.getByTestId("verdict-abandoned")); // B asks for its reason
      resolveA({ ok: true });
      await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
      expect(screen.getByLabelText("What didn’t work?")).toBeInTheDocument();
      expect(screen.queryByTestId("verdict-error")).not.toBeInTheDocument();
    });
  });
});
