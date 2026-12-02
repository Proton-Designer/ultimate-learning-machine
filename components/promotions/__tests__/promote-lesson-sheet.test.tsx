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

  it("offers the button in plain words, opens a form filled with the book's wording, and has no area picker", async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByRole("button", { name: "Try this for a few days" }));
    expect(await screen.findByLabelText(/What you.ll actually do/)).toHaveValue("Review a card after lunch.");
    expect(screen.getByText(/In a few days we.ll ask you whether it worked/)).toBeInTheDocument();
    expect(screen.queryByText(/area/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/thirty|30 days|month/i)).not.toBeInTheDocument();
  });

  it("saves the person's own wording for this lesson, closes, and refreshes the page", async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    const box = await screen.findByLabelText(/What you.ll actually do/);
    await user.clear(box);
    await user.type(box, "Ten minutes of recall every morning");
    await user.click(screen.getByTestId("promote-submit"));
    await waitFor(() => expect(promoteLessonMock).toHaveBeenCalledWith({ lessonId: L1, acceptedText: "Ten minutes of recall every morning" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText(/What you.ll actually do/)).not.toBeInTheDocument();
  });

  it("the save button is off while the text is empty", async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    await user.clear(await screen.findByLabelText(/What you.ll actually do/));
    expect(screen.getByTestId("promote-submit")).toBeDisabled();
  });

  it("A FAILED SAVE keeps what was typed and says why, in the server's own plain sentence", async () => {
    const user = userEvent.setup();
    promoteLessonMock.mockResolvedValue({ ok: false, message: "That book is hidden, so its lessons can't be tried. Restore the book first." });
    renderSheet();
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    const box = await screen.findByLabelText(/What you.ll actually do/);
    await user.clear(box);
    await user.type(box, "my own words");
    await user.click(screen.getByTestId("promote-submit"));
    expect(await screen.findByTestId("promote-error")).toHaveTextContent("That book is hidden");
    expect(screen.getByLabelText(/What you.ll actually do/)).toHaveValue("my own words");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("when the call itself fails (network), the text stays and the message says it did not go through", async () => {
    const user = userEvent.setup();
    promoteLessonMock.mockRejectedValue(new Error("network"));
    renderSheet();
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    await user.click(await screen.findByTestId("promote-submit"));
    expect(await screen.findByTestId("promote-error")).toHaveTextContent("That didn't go through. What you wrote is still here");
    expect(screen.getByLabelText(/What you.ll actually do/)).toHaveValue("Review a card after lunch.");
  });

  it("closing and opening again after a failed save still shows what was typed", async () => {
    const user = userEvent.setup();
    promoteLessonMock.mockResolvedValue({ ok: false, message: "Something went wrong. Nothing was saved. Please try again." });
    renderSheet();
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    const box = await screen.findByLabelText(/What you.ll actually do/);
    await user.clear(box);
    await user.type(box, "keep this");
    await user.click(screen.getByTestId("promote-submit"));
    await screen.findByTestId("promote-error");
    await user.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByLabelText(/What you.ll actually do/)).not.toBeInTheDocument());
    await user.click(screen.getByTestId("promote-lesson-trigger"));
    expect(await screen.findByLabelText(/What you.ll actually do/)).toHaveValue("keep this");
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
        <div data-testid="a"><PromoteLessonSheet lessonId={L1} lessonTitle="Lesson A" actionTemplate="Do A" existingPromotion={null} /></div>
        <div data-testid="b"><PromoteLessonSheet lessonId={L2} lessonTitle="Lesson B" actionTemplate="Do B" existingPromotion={null} /></div>
      </>,
    );
    await user.click(screen.getAllByTestId("promote-lesson-trigger")[0]!);
    await user.click(await screen.findByTestId("promote-submit")); // A is waiting
    resolveA({ ok: false, message: "Message that belongs to lesson A only" });
    await screen.findByText("Message that belongs to lesson A only");
    // lesson B's own form never shows A's message
    await user.click(screen.getByRole("button", { name: "Not now" }));
    await user.click(screen.getAllByTestId("promote-lesson-trigger")[1]!);
    expect(await screen.findByLabelText(/What you.ll actually do/)).toHaveValue("Do B");
    expect(screen.queryByText("Message that belongs to lesson A only")).not.toBeInTheDocument();
  });
});
