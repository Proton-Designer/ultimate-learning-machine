// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const addMoreIdea = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/more-ideas-actions", () => ({ addMoreIdea: (id: string) => addMoreIdea(id) }));

import { FAILS_TO_STOP, LOAD_FAILED, MoreIdeasPanel, NO_ANSWER, NO_KEY_MIDWAY, wordsFor } from "../more-ideas";

const MORE = { total: 3, ideas: [{ id: "i1", title: "One" }, { id: "i2", title: "Two" }] };
const open = () => screen.getByTestId("more-ideas").setAttribute("open", "");
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("more ideas", () => {
  it("an idea that uses much the same words as another says which; the others say nothing", () => {
    render(<MoreIdeasPanel more={{ total: 2, ideas: [{ id: "i1", title: "Guard your health", like: "Protect your health" }, { id: "i2", title: "Two" }] }} />);
    open();
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Uses much the same words as “Protect your health”.");
    expect(rows[1]).not.toHaveTextContent("same words");
    expect(screen.getByRole("button", { name: "Add: Guard your health" })).toBeEnabled();
  });
  it("nothing waiting: nothing shown; a failed read is said", () => {
    const { container, rerender } = render(<MoreIdeasPanel more={{ total: 0, ideas: [] }} />);
    expect(container.innerHTML).toBe("");
    rerender(<MoreIdeasPanel more="failed" />);
    expect(screen.getByRole("status").textContent).toBe(LOAD_FAILED);
  });
  it("says how many, what a press costs, and that not all are shown", () => {
    render(<MoreIdeasPanel more={MORE} />);
    open();
    const text = screen.getByTestId("more-ideas").textContent!;
    expect(text).toContain("3 more ideas found in this book");
    expect(text).toContain("up to 2 requests");
    expect(text).toContain("The first 2 are shown.");
  });
  it.each(["added", "rejected"] as const)("%s: said, the idea leaves the list, the number goes down once, also after the page's fresh list", async (status) => {
    addMoreIdea.mockResolvedValue({ status });
    const { rerender } = render(<MoreIdeasPanel more={MORE} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Add: One" }));
    await waitFor(() => expect(screen.getByTestId("more-ideas-message").textContent).toBe(wordsFor({ status })));
    expect(addMoreIdea).toHaveBeenCalledWith("i1");
    expect(screen.queryByRole("button", { name: "Add: One" })).toBeNull();
    expect(screen.getByTestId("more-ideas").textContent).toContain("2 more ideas");
    rerender(<MoreIdeasPanel more={{ total: 2, ideas: [{ id: "i2", title: "Two" }, { id: "i3", title: "Three" }] }} />);
    expect(screen.getByTestId("more-ideas").textContent).toContain("2 more ideas");
  });
  it("the answer is brought into view, once more for the fresh page that follows, and not for later ones", async () => {
    const into = vi.fn();
    Element.prototype.scrollIntoView = into;
    addMoreIdea.mockResolvedValue({ status: "added" });
    const { rerender } = render(<MoreIdeasPanel more={MORE} />);
    open();
    expect(into).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Add: One" }));
    await waitFor(() => expect(into).toHaveBeenCalledTimes(1));
    rerender(<MoreIdeasPanel more={{ total: 2, ideas: [{ id: "i2", title: "Two" }] }} />);
    expect(into).toHaveBeenCalledTimes(2);
    rerender(<MoreIdeasPanel more={{ total: 2, ideas: [{ id: "i2", title: "Two" }] }} />);
    expect(into).toHaveBeenCalledTimes(2);
  });
  it("no key: said with a way to Settings; the idea stays", async () => {
    addMoreIdea.mockResolvedValue({ status: "no_key" });
    render(<MoreIdeasPanel more={MORE} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Add: Two" }));
    await waitFor(() => expect(screen.getByRole("link", { name: "Open Settings" }).getAttribute("href")).toBe("/settings"));
    expect(screen.getByRole("button", { name: "Add: Two" })).toBeTruthy();
  });
  it("no answer: says it can't tell", async () => {
    addMoreIdea.mockRejectedValue(new Error("network"));
    render(<MoreIdeasPanel more={MORE} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Add: One" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(NO_ANSWER));
  });
});

describe("add all shown", () => {
  const ideas = (n: number) => ({ total: n + 7, ideas: Array.from({ length: n }, (_, i) => ({ id: `i${i + 1}`, title: `Idea ${i + 1}` })) });
  const message = () => screen.getByTestId("more-ideas-message").textContent;
  const press = (n: number) => fireEvent.click(screen.getByRole("button", { name: `Add all ${n} shown` }));
  const sent = () => addMoreIdea.mock.calls.map(([id]) => id);

  it("the cost is said before the press: two requests an idea, only for the ideas shown; one idea has no such button", () => {
    const { rerender } = render(<MoreIdeasPanel more={ideas(4)} />);
    open();
    expect(screen.getByTestId("more-ideas-all-cost").textContent).toContain("Up to 8 requests with your own AI key, inside your monthly limit.");
    rerender(<MoreIdeasPanel more={ideas(1)} />);
    expect(screen.queryByRole("button", { name: /^Add all/ })).toBeNull();
    expect(addMoreIdea).not.toHaveBeenCalled();
  });
  it("adds them in order, the next only when the one before is done, and says what happened to each", async () => {
    const answers: ((r: unknown) => void)[] = [];
    addMoreIdea.mockImplementation(() => new Promise((ok) => answers.push(ok)));
    render(<MoreIdeasPanel more={ideas(3)} />);
    open();
    press(3);
    await waitFor(() => expect(sent()).toEqual(["i1"]));
    expect(message()).toContain("Adding 1 of 3.");
    expect(screen.getByRole("button", { name: "Add: Idea 2" })).toBeDisabled();
    answers[0]!({ status: "added" });
    await waitFor(() => expect(sent()).toEqual(["i1", "i2"]));
    answers[1]!({ status: "rejected" });
    await waitFor(() => expect(sent()).toEqual(["i1", "i2", "i3"]));
    answers[2]!({ status: "gone" });
    await waitFor(() => expect(message()).toBe("1 idea added. 1 idea not supported by the quote, so off the list. 1 idea no longer waiting."));
  });
  it("Stop: the idea being added is finished, no other is sent", async () => {
    let answer!: (r: unknown) => void;
    addMoreIdea.mockImplementation(() => new Promise((ok) => (answer = ok)));
    render(<MoreIdeasPanel more={ideas(3)} />);
    open();
    press(3);
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    expect(message()).toContain("Stopping after this idea.");
    answer({ status: "added" });
    await waitFor(() => expect(message()).toBe("1 idea added. 2 ideas not added yet. Stopped."));
    expect(sent()).toEqual(["i1"]);
  });
  it("the list can't be read while it runs: the count and Stop stay, Stop still works, and the result is said", async () => {
    const answers: ((r: unknown) => void)[] = [];
    addMoreIdea.mockImplementation(() => new Promise((ok) => answers.push(ok)));
    const { rerender } = render(<MoreIdeasPanel more={ideas(4)} />);
    open();
    press(4);
    await waitFor(() => expect(sent()).toEqual(["i1"]));
    rerender(<MoreIdeasPanel more="failed" />);
    answers[0]!({ status: "added" });
    await waitFor(() => expect(sent()).toEqual(["i1", "i2"]));
    expect(message()).toContain("Adding 2 of 4.");
    expect(screen.getByTestId("more-ideas").textContent).toContain(LOAD_FAILED);
    expect(screen.getByTestId("more-ideas").textContent).not.toContain("0 more ideas");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    answers[1]!({ status: "added" });
    await waitFor(() => expect(message()).toBe("2 ideas added. 2 ideas not added yet. Stopped."));
    expect(sent()).toEqual(["i1", "i2"]);
    expect(screen.queryByRole("button", { name: /^Add/ })).toBeNull();
  });
  it("leaving the page stops it the same way", async () => {
    let answer!: (r: unknown) => void;
    addMoreIdea.mockImplementation(() => new Promise((ok) => (answer = ok)));
    const { unmount } = render(<MoreIdeasPanel more={ideas(3)} />);
    open();
    press(3);
    await waitFor(() => expect(sent()).toEqual(["i1"]));
    unmount();
    answer({ status: "added" });
    await new Promise((r) => setTimeout(r, 20));
    expect(sent()).toEqual(["i1"]);
  });
  it("the monthly limit ends it at once, in its own words", async () => {
    addMoreIdea.mockResolvedValueOnce({ status: "added" }).mockResolvedValue({ status: "limit", message: "You've reached your AI budget this month." });
    render(<MoreIdeasPanel more={ideas(4)} />);
    open();
    press(4);
    await waitFor(() => expect(message()).toBe("1 idea added. 3 ideas not added yet. You've reached your AI budget this month."));
    expect(sent()).toHaveLength(2);
  });
  it("no key ends it at once, with a way to Settings", async () => {
    addMoreIdea.mockResolvedValue({ status: "no_key" });
    render(<MoreIdeasPanel more={ideas(3)} />);
    open();
    press(3);
    await waitFor(() => expect(screen.getByRole("link", { name: "Open Settings" })).toBeTruthy());
    expect(message()).toBe(`0 ideas added. 3 ideas not added yet. ${NO_KEY_MIDWAY}`);
    expect(sent()).toHaveLength(1);
  });
  it("one that fails doesn't end it; so many in a row do", async () => {
    const failed = { status: "failed", message: "Your AI provider didn't answer. The idea wasn't added." };
    addMoreIdea.mockResolvedValueOnce(failed).mockResolvedValueOnce({ status: "added" }).mockResolvedValue(failed);
    render(<MoreIdeasPanel more={ideas(9)} />);
    open();
    press(9);
    await waitFor(() => expect(message()).toBe("1 idea added. 3 ideas couldn't be added. 5 ideas not added yet. Your AI provider didn't answer. The idea wasn't added."));
    expect(sent()).toHaveLength(2 + FAILS_TO_STOP);
  });
  it("no answer: ends it, and that idea is in none of the numbers because nobody knows", async () => {
    addMoreIdea.mockResolvedValueOnce({ status: "added" }).mockRejectedValue(new Error("network"));
    render(<MoreIdeasPanel more={ideas(4)} />);
    open();
    press(4);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(NO_ANSWER));
    expect(message()).toBe("1 idea added. 2 ideas not added yet. Stopped there.");
    expect(sent()).toHaveLength(2);
  });
});
