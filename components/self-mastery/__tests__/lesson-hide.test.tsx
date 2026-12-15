import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const hideLesson = vi.fn();
const unhideLesson = vi.fn();
vi.mock("@/app/(app)/library/hide-lesson-actions", () => ({ hideLesson: (...a: unknown[]) => hideLesson(...a), unhideLesson: (...a: unknown[]) => unhideLesson(...a) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

import { HiddenLessons, HideLessonButton } from "../lesson-hide";

beforeEach(() => {
  hideLesson.mockReset().mockResolvedValue({ status: "hidden", bookId: "b1" });
  unhideLesson.mockReset().mockResolvedValue({ status: "shown", bookId: "b1" });
});

const page = (hidden: { id: string; title: string }[] = []) =>
  render(
    <>
      <HideLessonButton lessonId="l1" title="Space your practice" />
      <HiddenLessons lessons={hidden} />
    </>,
  );

describe("the book page: hide a lesson, Undo, Restore", () => {
  it("Hide lesson hides it and says so, with Undo; Undo brings it back", async () => {
    page();
    fireEvent.click(screen.getByRole("button", { name: "Hide lesson: Space your practice" }));
    const toast = screen.getByTestId("hide-toast");
    await waitFor(() => expect(toast).toHaveTextContent("Lesson hidden, with its cards."));
    expect(hideLesson).toHaveBeenCalledWith("l1");
    fireEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(toast).toHaveTextContent("Lesson back, with its cards."));
    expect(unhideLesson).toHaveBeenCalledWith("l1");
    expect(within(toast).queryByRole("button", { name: "Undo" })).toBeNull();
  });
  it("a failed hide is said in plain words, with no Undo", async () => {
    hideLesson.mockResolvedValue({ status: "failed" });
    page();
    fireEvent.click(screen.getByRole("button", { name: "Hide lesson: Space your practice" }));
    await waitFor(() => expect(screen.getByTestId("hide-toast")).toHaveTextContent("Couldn't hide that lesson. Try again."));
    expect(within(screen.getByTestId("hide-toast")).queryByRole("button", { name: "Undo" })).toBeNull();
  });
  it("no hidden lessons: no section; some: folded under 'Hidden lessons (N)', each with Restore", async () => {
    const { unmount } = page();
    expect(screen.queryByTestId("hidden-lessons")).toBeNull();
    unmount();
    page([
      { id: "h1", title: "Old idea" },
      { id: "h2", title: "Another" },
    ]);
    const section = screen.getByTestId("hidden-lessons");
    expect(section.tagName).toBe("DETAILS");
    expect(section).not.toHaveAttribute("open");
    expect(within(section).getByText("Hidden lessons (2)")).toBeInTheDocument();
    fireEvent.click(within(section).getByRole("button", { name: "Restore: Old idea" }));
    await waitFor(() => expect(unhideLesson).toHaveBeenCalledWith("h1"));
    await waitFor(() => expect(screen.getByTestId("hide-toast")).toHaveTextContent("Lesson back, with its cards."));
  });
});
