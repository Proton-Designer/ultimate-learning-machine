// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const addMoreIdea = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/more-ideas-actions", () => ({ addMoreIdea: (id: string) => addMoreIdea(id) }));

import { LOAD_FAILED, MoreIdeasPanel, NO_ANSWER, wordsFor } from "../more-ideas";

const MORE = { total: 3, ideas: [{ id: "i1", title: "One" }, { id: "i2", title: "Two" }] };
const open = () => screen.getByTestId("more-ideas").setAttribute("open", "");
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("more ideas", () => {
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
