import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PromoteLessonSheet } from "../promote-lesson-sheet";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const promoteLessonMock = vi.fn(async (..._a: unknown[]): Promise<{ ok: true; promotionId: string } | { ok: false; message: string }> => ({ ok: true, promotionId: "p1" }));
vi.mock("@/app/(app)/personal/promotion-actions", () => ({ promoteLesson: (...a: unknown[]) => promoteLessonMock(...a), recordVerdict: vi.fn() }));

const L1 = "22222222-2222-4222-8222-222222222222";
const L2 = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  vi.clearAllMocks();
  promoteLessonMock.mockResolvedValue({ ok: true, promotionId: "p1" });
});

const cue = () => screen.getByLabelText("If this happens");
const action = () => screen.getByLabelText("I’ll");
const findCue = () => screen.findByLabelText("If this happens");

function renderSheet(over: Partial<React.ComponentProps<typeof PromoteLessonSheet>> = {}) {
  return render(<PromoteLessonSheet lessonId={L1} lessonTitle="Spacing" actionTemplate="Review a card after lunch." existingPromotion={null} {...over} />);
}

describe("PromoteLessonSheet", () => {
  it("a lesson with no proposed action shows nothing at all (no button that cannot work)", () => {
    const { container } = renderSheet({ actionTemplate: null });
    expect(container).toBeEmptyDOMElement();
    const blank = renderSheet({ actionTemplate: "   " });
    expect(blank.container).toBeEmptyDOMElement();
  });

  it("offers the button in plain words, opens a form of two parts filled from the book as far as it goes, and has no area picker", async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByRole("button", { name: "Try this for a few days" }));
    expect(await findCue()).toHaveValue("");
    expect(action()).toHaveValue("review a card after lunch.");
    expect(screen.getByTestId("promote-plan")).toHaveTextContent("Write both parts to see your plan.");
    expect(screen.getByText(/In a few days we.ll ask you whether it worked/)).toBeInTheDocument();
    expect(screen.queryByText(/area/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/thirty|30 days|month/i)).not.toBeInTheDocument();
  });

  it("a book action that says when: both parts are filled and the plan is shown as it will be saved", async () => {
    const user = userEvent.setup();
    renderSheet({ actionTemplate: "When a meeting ends, write down the next step." });
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    expect(await findCue()).toHaveValue("a meeting ends");
    expect(action()).toHaveValue("write down the next step.");
    expect(screen.getByTestId("promote-plan")).toHaveTextContent("Your plan: If a meeting ends, I'll write down the next step.");
    expect(screen.getByTestId("promote-submit")).toBeEnabled();
  });

  it("saves the person's own two parts for this lesson, closes, and refreshes the page", async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    await user.type(await findCue(), "my alarm rings");
    await user.clear(action());
    await user.type(action(), "recall for ten minutes");
    await user.click(screen.getByTestId("promote-submit"));
    await waitFor(() => expect(promoteLessonMock).toHaveBeenCalledWith({ lessonId: L1, cue: "my alarm rings", action: "recall for ten minutes" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText("I’ll")).not.toBeInTheDocument();
  });

  it("the save button is off while either part is empty, or only the words the form already says", async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    await findCue();
    const off = () => expect(screen.getByTestId("promote-submit")).toBeDisabled();
    off();
    await user.type(cue(), "If ");
    off();
    await user.type(cue(), "it rains");
    expect(screen.getByTestId("promote-submit")).toBeEnabled();
    await user.clear(action());
    off();
    await user.type(action(), "I'll ");
    off();
  });

  it("a part that fits once the form's own words are taken off is shown whole and sent as typed (the server measures the same)", async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    await user.click(await findCue());
    await user.paste(`When ${"c".repeat(300)}`);
    expect(screen.queryByText(/characters too long/)).toBeNull();
    expect(screen.getByTestId("promote-plan")).toHaveTextContent(`Your plan: If ${"c".repeat(300)}, I'll review a card after lunch.`);
    await user.click(screen.getByTestId("promote-submit"));
    await waitFor(() => expect(promoteLessonMock).toHaveBeenCalledWith({ lessonId: L1, cue: `When ${"c".repeat(300)}`, action: "review a card after lunch." }));
  });

  it("one too many is said in the singular", async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    await user.click(await findCue());
    await user.paste("c".repeat(301));
    expect(screen.getByText("1 character too long.")).toBeInTheDocument();
    expect(screen.getByTestId("promote-submit")).toBeDisabled();
  });

  it("a part that is too long is said and not saved: nothing is cut behind the person's back", async () => {
    const user = userEvent.setup();
    renderSheet({ actionTemplate: `When a meeting ends, ${"x".repeat(705)}` });
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    await findCue();
    expect(screen.getByText("5 characters too long.")).toBeInTheDocument();
    expect(screen.getByTestId("promote-submit")).toBeDisabled();
    expect(screen.getByTestId("promote-plan")).toHaveTextContent("Shorten what is too long to see your plan.");
    await user.click(cue());
    await user.paste("y".repeat(300));
    expect(screen.getAllByText(/characters too long/)).toHaveLength(2);
  });

  it("A FAILED SAVE keeps what was typed and says why, in the server's own plain sentence", async () => {
    const user = userEvent.setup();
    promoteLessonMock.mockResolvedValue({ ok: false, message: "That book is hidden, so its lessons can't be tried. Restore the book first." });
    renderSheet();
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    await user.type(await findCue(), "lunch ends");
    const box = action();
    await user.clear(box);
    await user.type(box, "my own words");
    await user.click(screen.getByTestId("promote-submit"));
    expect(await screen.findByTestId("promote-error")).toHaveTextContent("That book is hidden");
    expect(screen.getByLabelText("I’ll")).toHaveValue("my own words");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("when the call itself fails (network), the text stays and the message says it did not go through", async () => {
    const user = userEvent.setup();
    promoteLessonMock.mockRejectedValue(new Error("network"));
    renderSheet();
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    await user.type(await findCue(), "lunch ends");
    await user.click(screen.getByTestId("promote-submit"));
    expect(await screen.findByTestId("promote-error")).toHaveTextContent("That didn't go through. What you wrote is still here");
    expect(action()).toHaveValue("review a card after lunch.");
    expect(cue()).toHaveValue("lunch ends");
  });

  it("closing and opening again after a failed save still shows what was typed", async () => {
    const user = userEvent.setup();
    promoteLessonMock.mockResolvedValue({ ok: false, message: "Something went wrong. Nothing was saved. Please try again." });
    renderSheet();
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    await user.type(await findCue(), "lunch ends");
    const box = action();
    await user.clear(box);
    await user.type(box, "keep this");
    await user.click(screen.getByTestId("promote-submit"));
    await screen.findByTestId("promote-error");
    await user.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByLabelText("I’ll")).not.toBeInTheDocument());
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    expect(await screen.findByLabelText("I’ll")).toHaveValue("keep this");
    expect(screen.queryByTestId("promote-error")).not.toBeInTheDocument();
  });

  it("a lesson that is already being tried shows what was chosen and the check-in day, with no form and no button", () => {
    renderSheet({ existingPromotion: { id: "p1", acceptedText: "Ten minutes every morning", dueLabel: "Friday, December 4" } });
    expect(screen.getByTestId("promotion-active")).toHaveTextContent("Ten minutes every morning");
    expect(screen.getByTestId("promotion-active")).toHaveTextContent("Check in on Friday, December 4");
    expect(screen.queryByTestId("promote-lesson-trigger")).not.toBeInTheDocument();
  });

  it("LATE ANSWERS: a save of lesson A that comes back late changes nothing about lesson B", async () => {
    const user = userEvent.setup();
    let resolveA!: (v: { ok: false; message: string }) => void;
    promoteLessonMock.mockImplementation((input: unknown) =>
      (input as { lessonId: string }).lessonId === L1 ? new Promise((r) => { resolveA = r as typeof resolveA; }) : Promise.resolve({ ok: true as const, promotionId: "pB" }),
    );
    render(
      <>
        <div data-testid="a"><PromoteLessonSheet lessonId={L1} lessonTitle="Lesson A" actionTemplate="When it is A, do A" existingPromotion={null} /></div>
        <div data-testid="b"><PromoteLessonSheet lessonId={L2} lessonTitle="Lesson B" actionTemplate="When it is B, do B" existingPromotion={null} /></div>
      </>,
    );
    await user.click(screen.getAllByTestId("promote-lesson-trigger")[0]!);
    await user.click(await screen.findByTestId("promote-submit")); // A is waiting
    resolveA({ ok: false, message: "Message that belongs to lesson A only" });
    await screen.findByText("Message that belongs to lesson A only");
    // lesson B's own form never shows A's message
    await user.click(screen.getByRole("button", { name: "Not now" }));
    await user.click(screen.getAllByTestId("promote-lesson-trigger")[1]!);
    expect(await screen.findByLabelText("I’ll")).toHaveValue("do B");
    expect(screen.queryByText("Message that belongs to lesson A only")).not.toBeInTheDocument();
  });

  describe("the lesson changes while a save is running", () => {
    it("the reply for lesson A does not touch lesson B on screen now: no message, B's own wording, form closed; the page is still refreshed after a success", async () => {
      const user = userEvent.setup();
      let resolveA!: (v: { ok: boolean; message?: string; promotionId?: string }) => void;
      promoteLessonMock.mockImplementation(() => new Promise((r) => { resolveA = r as typeof resolveA; }));
      const { rerender } = render(<PromoteLessonSheet lessonId={L1} lessonTitle="Lesson A" actionTemplate="When it is A, do A" existingPromotion={null} />);
      await user.click(screen.getByTestId("promote-lesson-trigger"));
      await user.click(await screen.findByTestId("promote-submit")); // A is saving
      rerender(<PromoteLessonSheet lessonId={L2} lessonTitle="Lesson B" actionTemplate="When it is B, do B" existingPromotion={null} />);
      // B starts clean: closed, and with B's own wording when opened
      await waitFor(() => expect(screen.queryByLabelText("I’ll")).not.toBeInTheDocument());
      resolveA({ ok: false, message: "Message that belongs to lesson A only" });
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByText("Message that belongs to lesson A only")).not.toBeInTheDocument();
      expect(refresh).not.toHaveBeenCalled(); // a failure of A changes nothing anywhere
      await user.click(screen.getByTestId("promote-lesson-trigger"));
      expect(await screen.findByLabelText("I’ll")).toHaveValue("do B");
      expect(screen.queryByTestId("promote-error")).not.toBeInTheDocument();
    });

    it("a late SUCCESS for lesson A refreshes the page (the data changed) but does not close or change lesson B's form", async () => {
      const user = userEvent.setup();
      let resolveA!: (v: { ok: true; promotionId: string }) => void;
      promoteLessonMock.mockImplementation(() => new Promise((r) => { resolveA = r as typeof resolveA; }));
      const { rerender } = render(<PromoteLessonSheet lessonId={L1} lessonTitle="Lesson A" actionTemplate="When it is A, do A" existingPromotion={null} />);
      await user.click(screen.getByTestId("promote-lesson-trigger"));
      await user.click(await screen.findByTestId("promote-submit"));
      rerender(<PromoteLessonSheet lessonId={L2} lessonTitle="Lesson B" actionTemplate="When it is B, do B" existingPromotion={null} />);
      await user.click(screen.getByTestId("promote-lesson-trigger"));
      await screen.findByLabelText("I’ll");
      resolveA({ ok: true, promotionId: "pA" });
      await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
      expect(screen.getByLabelText("I’ll")).toHaveValue("do B"); // still open, still B
    });

    it("a late failure of the call itself (network) for lesson A is not shown for lesson B either", async () => {
      const user = userEvent.setup();
      let rejectA!: (e: Error) => void;
      promoteLessonMock.mockImplementation(() => new Promise((_r, rej) => { rejectA = rej; }));
      const { rerender } = render(<PromoteLessonSheet lessonId={L1} lessonTitle="Lesson A" actionTemplate="When it is A, do A" existingPromotion={null} />);
      await user.click(screen.getByTestId("promote-lesson-trigger"));
      await user.click(await screen.findByTestId("promote-submit"));
      rerender(<PromoteLessonSheet lessonId={L2} lessonTitle="Lesson B" actionTemplate="When it is B, do B" existingPromotion={null} />);
      await user.click(screen.getByTestId("promote-lesson-trigger"));
      await screen.findByLabelText("I’ll");
      rejectA(new Error("network"));
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByTestId("promote-error")).not.toBeInTheDocument();
    });
  });
});
