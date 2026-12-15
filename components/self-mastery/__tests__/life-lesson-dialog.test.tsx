import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const makeLifeLessonDraft = vi.fn();
const addLifeLesson = vi.fn();
vi.mock("@/app/(app)/library/life-lesson-actions", () => ({
  makeLifeLessonDraft: (s: unknown) => makeLifeLessonDraft(s),
  addLifeLesson: (s: unknown, d: unknown) => addLifeLesson(s, d),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

import { LifeLessonDialog } from "../life-lesson-dialog";
import { NO_KEY_WORDS, type LifeLessonDraft } from "@/lib/self-mastery/life-lessons/shape";

const STORY = "I said yes to a deadline before checking my calendar and lost my weekend.";
const DRAFT: LifeLessonDraft = {
  title: "Check before you commit",
  idea: "Look at what you have on before agreeing to a date.",
  whyItWorks: "A blind promise borrows time already given away.",
  howToUse: "Say you'll confirm today, then check.",
  example: "You agreed to Friday and lost your weekend.",
  cards: [
    { kind: "free_recall", prompt: "What did you learn about deadlines?", answer: "Look at what you have on before agreeing to a date." },
    { kind: "why", prompt: "Why does a quick yes cost you later?", answer: "A blind promise borrows time already given away." },
    { kind: "application", prompt: "Your boss asks for Monday. What do you do?", answer: "Check first, then give a date you can keep." },
  ],
};

const press = async (name: RegExp | string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};
const openAndWrite = async (story = STORY) => {
  render(<LifeLessonDialog />);
  await press(/My lesson/);
  fireEvent.change(screen.getByLabelText("What happened, and what did you learn?"), { target: { value: story } });
};

beforeEach(() => {
  vi.clearAllMocks();
  makeLifeLessonDraft.mockResolvedValue({ status: "drafted", draft: DRAFT });
  addLifeLesson.mockResolvedValue({ status: "saved", bookId: "b" });
});

describe("Lesson from my life", () => {
  it("opens a dialog with the question and asks nothing by itself", async () => {
    render(<LifeLessonDialog />);
    await press(/My lesson/);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("What happened, and what did you learn?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make my cards" })).toBeDisabled();
    expect(makeLifeLessonDraft).not.toHaveBeenCalled();
  });
  it("a story too short is said, not sent", async () => {
    await openAndWrite("too short");
    await press("Make my cards");
    expect(screen.getByTestId("life-words")).toHaveTextContent("at least 20 characters");
    expect(makeLifeLessonDraft).not.toHaveBeenCalled();
  });
  it("Make my cards → the lesson and the three cards (RECALL / WHY / SCENARIO) are shown; nothing is added until 'Add to my review'", async () => {
    await openAndWrite();
    await press("Make my cards");
    expect(makeLifeLessonDraft).toHaveBeenCalledWith(STORY);
    const preview = screen.getByTestId("life-preview");
    expect(preview).toHaveTextContent(DRAFT.title);
    expect(preview).toHaveTextContent(DRAFT.example);
    expect(screen.getAllByTestId("life-card").map((c) => within(c).getByText(/^(Recall|Why|Scenario)$/).textContent)).toEqual(["Recall", "Why", "Scenario"]);
    expect(addLifeLesson).not.toHaveBeenCalled();
    await press("Add to my review");
    expect(addLifeLesson).toHaveBeenCalledWith(STORY, DRAFT);
    expect(screen.getByRole("heading", { name: "Added to your review" })).toBeInTheDocument();
  });
  it("Try again asks the AI again with the same story", async () => {
    await openAndWrite();
    await press("Make my cards");
    await press("Try again");
    expect(makeLifeLessonDraft).toHaveBeenCalledTimes(2);
    expect(makeLifeLessonDraft).toHaveBeenLastCalledWith(STORY);
  });
  it("no AI key: says so with a link to Settings, the story stays", async () => {
    makeLifeLessonDraft.mockResolvedValue({ status: "no_key" });
    await openAndWrite();
    await press("Make my cards");
    expect(screen.getByTestId("life-no-key")).toHaveTextContent(NO_KEY_WORDS);
    expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings");
    expect(screen.getByLabelText("What happened, and what did you learn?")).toHaveValue(STORY);
  });
  it("the AI fails: its plain words are shown, the story stays", async () => {
    makeLifeLessonDraft.mockResolvedValue({ status: "failed", message: "Your AI provider didn't answer. Nothing was made. Try again." });
    await openAndWrite();
    await press("Make my cards");
    expect(screen.getByTestId("life-words")).toHaveTextContent("didn't answer");
    expect(screen.getByLabelText("What happened, and what did you learn?")).toHaveValue(STORY);
  });
  it("saving fails: said, and the preview stays to try again", async () => {
    addLifeLesson.mockResolvedValue({ status: "failed", message: "Your lesson couldn't be saved just now. Nothing was added. Try again." });
    await openAndWrite();
    await press("Make my cards");
    await press("Add to my review");
    expect(screen.getByTestId("life-words")).toHaveTextContent("couldn't be saved");
    expect(screen.getByTestId("life-preview")).toBeInTheDocument();
  });
  it("an action that throws is a plain message, never a crash", async () => {
    makeLifeLessonDraft.mockRejectedValue(new Error("boom"));
    await openAndWrite();
    await press("Make my cards");
    expect(screen.getByRole("alert")).toHaveTextContent(/Nothing was added|Try again/);
  });
});
