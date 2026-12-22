import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const addNotesPart = vi.fn();
const clearWaitingNotes = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/learning-notes-actions", () => ({ addNotesPart: (...a: unknown[]) => addNotesPart(...a), clearWaitingNotes: (...a: unknown[]) => clearWaitingNotes(...a) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

import { LearningNotes, LEFT_WORDS, NOTES_NO_KEY } from "../learning-notes";

const done = (over = {}) => ({ status: "done", added: [], joined: [], already: [], left: [], ...over });
const box = () => screen.getByLabelText<HTMLTextAreaElement>("Your notes");
const write = (text: string) => fireEvent.change(box(), { target: { value: text } });
const press = (name: string) => act(async () => void fireEvent.click(screen.getByText(name, { selector: "button" })));
const TEN = Array.from({ length: 10 }, (_, i) => `point ${i}`).join("\n");

beforeEach(() => {
  addNotesPart.mockReset().mockResolvedValue(done());
  clearWaitingNotes.mockReset().mockResolvedValue({ ok: true });
});

describe("notes on a finished book", () => {
  it("closed and empty by default; nothing is sent until the press", () => {
    render(<LearningNotes bookId="b" waiting="" />);
    expect(screen.getByTestId("learning-notes")).not.toHaveAttribute("open");
    expect(screen.getByText("Add to lessons")).toBeDisabled();
    expect(addNotesPart).not.toHaveBeenCalled();
  });
  it("long notes go part by part; the result names every lesson and links to it", async () => {
    addNotesPart
      .mockResolvedValueOnce(done({ added: [{ id: "n", title: "New one" }], joined: [{ id: "o", title: "Old one" }] }))
      .mockResolvedValueOnce(done({ joined: [{ id: "o", title: "Old one" }], already: [{ id: "c", title: "Covered" }] }));
    render(<LearningNotes bookId="b" waiting="" />);
    write(TEN);
    await press("Add to lessons");
    expect(addNotesPart.mock.calls.map((c) => [c[1].split("\n").length, c[2]])).toEqual([[8, "point 8\npoint 9"], [2, ""]]);
    expect(box().value).toBe("");
    expect(screen.getByText("1 lesson added, first among this book's new cards")).toBeInTheDocument();
    expect(screen.getAllByText("Old one")).toHaveLength(1);
    expect(screen.getByText("Covered")).toHaveAttribute("href", "#lesson-c");
  });
  it("a part that fails stops there: what is in is said, the rest stays in the box", async () => {
    addNotesPart.mockResolvedValueOnce(done({ added: [{ id: "n", title: "New one" }] })).mockResolvedValueOnce({ status: "limit", message: "budget reached" });
    render(<LearningNotes bookId="b" waiting="" />);
    write(TEN);
    await press("Add to lessons");
    expect(screen.getByText("New one")).toBeInTheDocument();
    expect(screen.getByText("budget reached")).toBeInTheDocument();
    expect(box().value).toBe("point 8\npoint 9");
  });
  it("lines in no lesson come back to the box, said", async () => {
    addNotesPart.mockResolvedValueOnce(done({ left: ["Chapter 3"] }));
    render(<LearningNotes bookId="b" waiting="" />);
    write("Chapter 3");
    await press("Add to lessons");
    expect(box().value).toBe("Chapter 3");
    expect(screen.getByText(LEFT_WORDS)).toBeInTheDocument();
  });
  it("no key: said, with the way to Settings, and the notes stay", async () => {
    addNotesPart.mockResolvedValueOnce({ status: "no_key" });
    render(<LearningNotes bookId="b" waiting="" />);
    write("a point");
    await press("Add to lessons");
    expect(screen.getByText(NOTES_NO_KEY)).toBeInTheDocument();
    expect(box().value).toBe("a point");
  });
  it("notes left from the upload are in the open box, can be cleared, and the panel stays open when they're used up", async () => {
    const { rerender } = render(<LearningNotes bookId="b" waiting="left over" />);
    expect(box().value).toBe("left over");
    rerender(<LearningNotes bookId="b" waiting="" />);
    expect(screen.getByTestId("learning-notes")).toHaveAttribute("open");
    rerender(<LearningNotes bookId="b" waiting="left over" />);
    await press("Clear these notes");
    expect(clearWaitingNotes).toHaveBeenCalledWith("b");
    expect(box().value).toBe("");
  });
});
