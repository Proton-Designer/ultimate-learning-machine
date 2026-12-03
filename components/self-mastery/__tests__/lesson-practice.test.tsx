import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const practiceTurn = vi.fn();
const practiceFeedback = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/practice-actions", () => ({ practiceTurn: (...a: unknown[]) => practiceTurn(...a), practiceFeedback: (...a: unknown[]) => practiceFeedback(...a) }));

import { CLOSE_WORDS, LessonPractice } from "../lesson-practice";
import { COST_WORDS, PLAYING_WORDS, SITUATIONS, TURNS_MAX } from "@/lib/self-mastery/practice/rules";

async function start() {
  const user = userEvent.setup();
  render(<LessonPractice lessonId="l1" lessonTitle="Ask first" />);
  await user.click(screen.getByRole("button", { name: "Practice this" }));
  expect(screen.getByText(PLAYING_WORDS)).toBeInTheDocument();
  expect(screen.getByText(new RegExp(COST_WORDS.slice(0, 40)))).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "A sales call" }));
  await user.click(screen.getByRole("button", { name: "Start" }));
  return user;
}
const box = () => screen.getByLabelText(/What you say/);

beforeEach(() => {
  practiceTurn.mockReset().mockResolvedValue({ status: "said", reply: "Why now?" });
  practiceFeedback.mockReset().mockResolvedValue({ status: "feedback", well: [{ point: "Plain.", quote: "hello there" }], missed: [], tryThis: "Ask.", leftOut: 1 });
});

describe("practising a lesson", () => {
  it("one press, one turn; a failed turn adds nothing and keeps the words; then feedback", async () => {
    const user = await start();
    expect(practiceTurn).not.toHaveBeenCalled();
    practiceTurn.mockResolvedValueOnce({ status: "failed", message: "Your AI provider didn't answer." });
    await user.type(box(), "hello there");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Your AI provider didn't answer.")).toBeInTheDocument();
    expect(screen.queryAllByTestId("practice-line")).toHaveLength(0);
    expect(box()).toHaveValue("hello there");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Why now?")).toBeInTheDocument();
    expect(box()).toHaveValue("");
    expect(practiceTurn.mock.calls[1]).toEqual(["l1", SITUATIONS[1][1], [{ who: "you", text: "hello there" }]]);
    expect(screen.getByText(`What you say (turn 2 of ${TURNS_MAX})`)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "End and get feedback" }));
    expect(await screen.findByTestId("practice-feedback")).toHaveTextContent("You wrote: “hello there”");
    expect(screen.getByText("1 point quoted words you didn't write and is left out.")).toBeInTheDocument();
    expect(practiceFeedback).toHaveBeenCalledTimes(1);
  });

  it("closing asks first once something was written, by the X and by Escape", async () => {
    const user = await start();
    await user.type(box(), "draft");
    await user.keyboard("{Escape}");
    expect(screen.getByText(CLOSE_WORDS)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep practising" }));
    expect(box()).toHaveValue("draft");
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Close and lose it" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Practice this" }));
    expect(screen.getByLabelText(/The situation/)).toHaveValue("");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("after the tenth turn there is no box, only the feedback", async () => {
    const user = await start();
    for (let i = 0; i < TURNS_MAX; i++) {
      await user.type(box(), "x");
      await user.click(screen.getByRole("button", { name: "Send" }));
    }
    expect(screen.queryByLabelText(/What you say/)).not.toBeInTheDocument();
    expect(screen.getByText(`That was the last of the ${TURNS_MAX} turns.`)).toBeInTheDocument();
    expect(practiceTurn).toHaveBeenCalledTimes(TURNS_MAX);
  });
});
