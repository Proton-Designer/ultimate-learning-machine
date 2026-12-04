import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const makeLessonAngle = vi.fn();
const removeLessonAngle = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/angle-actions", () => ({ makeLessonAngle: (...a: unknown[]) => makeLessonAngle(...a), removeLessonAngle: (...a: unknown[]) => removeLessonAngle(...a) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

import { AI_NOTE, BLOCKER_WORDS, LOAD_FAILED, LessonAngles, NOT_SET_UP, sentWords, type LessonAnglesState } from "../lesson-angles";

const show = (state: Exclude<LessonAnglesState, null> = { saved: {}, hasAbout: false }) => render(<LessonAngles lessonId="l" lessonTitle="Space it" state={state} />);
const click = async (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name, hidden: true })));

beforeEach(() => {
  vi.clearAllMocks();
  removeLessonAngle.mockResolvedValue({ ok: true });
});

describe("More on this idea", () => {
  it("nothing is asked by showing it; the four buttons and what each press sends are there", () => {
    show();
    for (const name of ["Full lesson", "Analogy", "Worked example", "When this doesn't work"]) expect(screen.getByRole("button", { name: `${name}: Space it`, hidden: true })).toBeEnabled();
    expect(screen.getByText(sentWords(false))).toBeInTheDocument();
    expect(sentWords(true)).toContain("what you wrote under About you");
    expect(screen.getByText(AI_NOTE)).toBeInTheDocument();
    expect(makeLessonAngle).not.toHaveBeenCalled();
  });
  it("a press asks once for that kind; the full lesson shows its four parts in order with the true reading time; remove takes it away", async () => {
    makeLessonAngle.mockResolvedValue({ status: "made", angle: { kind: "full", parts: { why: "WHY", idea: "IDEA", example: "EXAMPLE", use: "USE" } } });
    show();
    await click("Full lesson: Space it");
    expect(makeLessonAngle).toHaveBeenCalledExactlyOnceWith("l", "full");
    const shown = screen.getByTestId("angle-full").textContent!;
    expect(shown).toBe("4 words, under 1 min readWhy it mattersWHYThe idea in plain wordsIDEAAn exampleEXAMPLEHow to use itUSE");
    await click("Remove: Full lesson, Space it");
    expect(removeLessonAngle).toHaveBeenCalledWith("l", "full");
    expect(screen.queryByTestId("angle-full")).toBeNull();
  });
  it("a refusal is said under its button and what was saved stays", async () => {
    makeLessonAngle.mockResolvedValueOnce({ status: "failed", message: "Nope, nothing was saved." }).mockResolvedValueOnce({ status: "blocked", blocker: "no_key" });
    show({ saved: { analogy: { kind: "analogy", text: "OLD" } }, hasAbout: false });
    await click("Write again: Analogy, Space it");
    expect(screen.getByTestId("angle-said-analogy")).toHaveTextContent("Nope, nothing was saved.");
    expect(screen.getByTestId("angle-analogy")).toHaveTextContent("OLD");
    await click("Worked example: Space it");
    expect(screen.getByTestId("angle-said-example")).toHaveTextContent(BLOCKER_WORDS.no_key);
    expect(screen.getByRole("link", { name: "Open settings", hidden: true })).toHaveAttribute("href", "/settings");
  });
  it("a refusal stays under its button when other buttons are pressed, and goes when that button is pressed again", async () => {
    makeLessonAngle.mockResolvedValueOnce({ status: "failed", message: "Too short, nothing was saved." });
    show();
    await click("Full lesson: Space it");
    makeLessonAngle.mockResolvedValueOnce({ status: "made", angle: { kind: "analogy", text: "NEW" } });
    await click("Analogy: Space it");
    makeLessonAngle.mockResolvedValueOnce({ status: "failed", message: "Another trouble." });
    await click("Worked example: Space it");
    await click("Remove: Analogy, Space it");
    expect(screen.getByTestId("angle-said-full")).toHaveTextContent("Too short, nothing was saved.");
    expect(screen.getByTestId("angle-said-example")).toHaveTextContent("Another trouble.");
    makeLessonAngle.mockReturnValueOnce(new Promise(() => {}));
    await click("Full lesson: Space it");
    expect(screen.getByTestId("angle-said-full")).toHaveTextContent("");
    expect(screen.getByTestId("angle-said-example")).toHaveTextContent("Another trouble.");
  });
  it("a press that got no answer is said under its own button, and stays while another is pressed", async () => {
    makeLessonAngle.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({ status: "made", angle: { kind: "analogy", text: "NEW" } });
    show();
    await click("Full lesson: Space it");
    const notice = screen.getByRole("alert", { hidden: true });
    expect(screen.getByRole("button", { name: "Full lesson: Space it", hidden: true }).parentElement).toContainElement(notice);
    await click("Analogy: Space it");
    expect(screen.getByRole("alert", { hidden: true })).toBe(notice);
  });
  it.each([["not_set_up", NOT_SET_UP], ["failed", LOAD_FAILED]] as const)("%s is said, with no buttons", (state, words) => {
    show(state);
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByRole("button", { hidden: true })).toBeNull();
  });
});
