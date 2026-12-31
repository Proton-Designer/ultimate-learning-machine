// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
const reveal = vi.fn();
const addFile = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({ revealCardAnswer: (...a: unknown[]) => reveal(...a) }));
vi.mock("@/app/(app)/personal/promotion-actions", () => ({ promoteLesson: vi.fn() }));
vi.mock("@/app/(app)/review/training/actions", () => ({ addTrainingFile: (...a: unknown[]) => addFile(...a) }));
vi.mock("../../session/retrieval-session-overlay", () => ({ RetrievalSessionOverlay: ({ open, training }: { open: boolean; training?: boolean }) => (open ? <p>session {String(training)}</p> : null) }));

import { NOT_A_TRAINING_FILE, type TrainingPage } from "@/lib/self-mastery/training/shape";
import { CARDS_FIRST, TrainingView } from "../training-view";

const today = [1, 2, 3, 4].map((n) => ({ lessonId: `l${n}`, cardId: `c${n}`, title: `Practice ${n}`, use: null }));
const track = (more: Partial<TrainingPage> = {}): TrainingPage => ({ bookId: "b", title: "Mine", stages: [{ name: "Onboarding call", practices: 10, begun: 4, solid: 1 }], ready: 5, answeredToday: 0, today: [], ...more });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("the training page", () => {
  it("without a track only offers to add a file", () => {
    render(<TrainingView track={null} trying={null} />);
    expect(screen.getByTestId("training-none").textContent).toContain("Only you can see it");
    expect(screen.getByLabelText("Add a training file")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /start/i })).toBeNull();
  });
  it("opens the training session, and the later steps wait for the cards", () => {
    render(<TrainingView track={track()} trying={{}} />);
    expect(screen.getAllByText(CARDS_FIRST)).toHaveLength(2);
    expect(screen.getByTestId("training-stage").textContent).toContain("1 solid, 3 learning, 6 new");
    fireEvent.click(screen.getByRole("button", { name: "Start (5 cards)" }));
    expect(screen.getByText("session true")).toBeTruthy();
  });
  it("shows the points only after the person said it, and another practice starts hidden again", async () => {
    reveal.mockResolvedValue("• One.\n• Two.");
    render(<TrainingView track={track({ today, ready: 0, answeredToday: 4 })} trying={{}} />);
    expect(screen.getByTestId("training-cards-done").textContent).toBe("Cards done for today.");
    expect(reveal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /I said it/ }));
    await waitFor(() => expect(screen.getByText(/• One\./)).toBeTruthy());
    expect(reveal).toHaveBeenCalledWith("c1");
    fireEvent.click(screen.getByRole("button", { name: "Another one" }));
    expect(screen.queryByText(/• One\./)).toBeNull();
  });
  it("offers three of today's practices to use, each with its plan button", () => {
    render(<TrainingView track={track({ today })} trying={{ l1: { id: "p", acceptedText: "If a call starts, I'll ask.", dueLabel: "Friday" } }} />);
    const offered = screen.getAllByTestId("training-use");
    expect(offered).toHaveLength(3);
    expect(offered[0]!.textContent).toContain("If a call starts, I'll ask.");
    expect(offered[1]!.querySelector("button")).toBeTruthy();
  });
  it("adds a file and says what happened, or why not", async () => {
    render(<TrainingView track={track()} trying={{}} />);
    const input = screen.getByLabelText("Add or update practices");
    const choose = () => fireEvent.change(input, { target: { files: [Object.assign(new File(["{}"], "a.json"), { text: async () => "{}" })] } });
    addFile.mockResolvedValueOnce({ ok: false, message: NOT_A_TRAINING_FILE });
    choose();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(NOT_A_TRAINING_FILE));
    expect(refresh).not.toHaveBeenCalled();
    addFile.mockResolvedValueOnce({ ok: true, practices: 10, added: 2 });
    choose();
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("10 practices read: 2 new, 8 updated"));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
