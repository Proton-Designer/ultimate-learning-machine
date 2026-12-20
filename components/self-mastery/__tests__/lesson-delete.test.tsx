import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const deleteLesson = vi.fn();
const deleteCard = vi.fn();
vi.mock("@/app/(app)/library/delete-lesson-actions", () => ({ deleteLesson: (...a: unknown[]) => deleteLesson(...a), deleteCard: (...a: unknown[]) => deleteCard(...a) }));
vi.mock("@/app/(app)/library/hide-lesson-actions", () => ({ hideLesson: vi.fn(), unhideLesson: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

import { DeleteLessonButton, ManageCards, lessonDeleteWords } from "../lesson-delete";
import { HiddenLessons } from "../lesson-hide";

beforeEach(() => {
  deleteLesson.mockReset().mockResolvedValue({ status: "deleted", bookId: "b1" });
  deleteCard.mockReset().mockResolvedValue({ status: "deleted", bookId: "b1", lessonId: "l1" });
});

describe("Delete lesson", () => {
  it("never deletes on one click: it asks first, says what goes, and Keep it deletes nothing", async () => {
    render(<DeleteLessonButton lessonId="l1" title="Space your practice" cardCount={3} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete lesson: Space your practice" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("its 3 flashcards and their review history for good");
    expect(dialog).toHaveTextContent("can't be undone");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(deleteLesson).not.toHaveBeenCalled();
  });
  it("Delete deletes the lesson and closes", async () => {
    render(<DeleteLessonButton lessonId="l1" title="Space your practice" cardCount={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete lesson: Space your practice" }));
    fireEvent.click(await screen.findByTestId("confirm-delete-lesson"));
    await waitFor(() => expect(deleteLesson).toHaveBeenCalledWith("l1"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("a failed delete stays open and says so", async () => {
    deleteLesson.mockResolvedValue({ status: "failed" });
    render(<DeleteLessonButton lessonId="l1" title="Space your practice" cardCount={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete lesson: Space your practice" }));
    fireEvent.click(await screen.findByTestId("confirm-delete-lesson"));
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn't go through.");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
  it("counts flashcards in plain words", () => {
    expect(lessonDeleteWords(1)).toContain("its 1 flashcard and");
    expect(lessonDeleteWords(null)).toContain("its flashcards and");
  });
});

describe("Manage cards", () => {
  const cards = [
    { cardId: "c1", promptType: "free_recall" as const, prompt: "What is spacing?", state: "review" as const, stability: 3, lastReviewAt: null },
    { cardId: "c2", promptType: "why" as const, state: "new" as const, stability: null, lastReviewAt: null },
  ];
  it("lists each card's question, folded, and deletes one after asking", async () => {
    render(<ManageCards cards={cards} />);
    const section = screen.getByTestId("manage-cards");
    expect(section.tagName).toBe("DETAILS");
    expect(within(section).getByText("Manage cards (2)")).toBeInTheDocument();
    expect(within(section).getByText("What is spacing?")).toBeInTheDocument();
    fireEvent.click(within(section).getByRole("button", { name: "Delete card: What is spacing?" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("What is spacing?");
    fireEvent.click(within(dialog).getByTestId("confirm-delete-card"));
    await waitFor(() => expect(deleteCard).toHaveBeenCalledWith("c1"));
  });
  it("a card without a question still gets a name", () => {
    render(<ManageCards cards={cards} />);
    expect(screen.getByRole("button", { name: "Delete card: Card 2 (Why)" })).toBeInTheDocument();
  });
  it("no cards: nothing", () => {
    const { container } = render(<ManageCards cards={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Hidden lessons: Delete for good", () => {
  it("sits next to Restore and deletes after asking", async () => {
    render(<HiddenLessons lessons={[{ id: "h1", title: "Old idea" }]} />);
    const section = screen.getByTestId("hidden-lessons");
    expect(within(section).getByRole("button", { name: "Restore: Old idea" })).toBeInTheDocument();
    fireEvent.click(within(section).getByRole("button", { name: "Delete for good: Old idea" }));
    fireEvent.click(await screen.findByTestId("confirm-delete-hidden-lesson"));
    await waitFor(() => expect(deleteLesson).toHaveBeenCalledWith("h1"));
  });
});
