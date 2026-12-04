import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const lookForDisagreement = vi.fn();
vi.mock("@/app/(app)/library/concepts/pair-actions", () => ({ lookForDisagreement: () => lookForDisagreement() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

import { ASK_WORDS, FAILED_WORDS, NOT_SET_UP_WORDS, NO_ANSWER, PairClash } from "../pair-clash";

const pair = { key: "x y", verdict: "disagree" as const, comparedOn: "3 December 2026", sides: [{ lessonId: "x", bookId: "b1", bookTitle: "Apples", title: "Raise", reason: "says up" }, { lessonId: "y", bookId: "b2", bookTitle: "Beans", title: "Lower", reason: "says down" }] };
// braces: a function handed back from beforeEach would be run after each test as its clean-up
beforeEach(() => {
  lookForDisagreement.mockReset().mockResolvedValue({ status: "saved", message: "Looked at 1 pair." });
});
const press = () => fireEvent.click(screen.getByRole("button", { name: "Look for disagreement" }));

describe("agree or clash across books", () => {
  it("says how many pairs, what is sent and that others aren't looked at; asks nothing by itself", () => {
    render(<PairClash view={{ status: "ok", hasKey: true, pairs: [] }} />);
    expect(screen.getByText(ASK_WORDS)).toBeTruthy();
    expect(ASK_WORDS).toContain("up to 5 pairs");
    expect(ASK_WORDS).toContain("1 request");
    expect(ASK_WORDS).toContain("Other pairs aren't looked at.");
    expect(lookForDisagreement).not.toHaveBeenCalled();
  });
  it("a saved pair: verdict, each book's reason and a link to each idea", () => {
    render(<PairClash view={{ status: "ok", hasKey: true, pairs: [pair] }} />);
    expect(screen.getByText("They disagree")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Raise" })).toHaveAttribute("href", "/library/b1#lesson-x");
    expect(screen.getByRole("link", { name: "Lower" })).toHaveAttribute("href", "/library/b2#lesson-y");
    expect(screen.getByTestId("pair")).toHaveTextContent("Beans: says down");
    expect(screen.getByText(/It can be wrong/)).toBeTruthy();
  });
  it("a press says what came of it", async () => {
    render(<PairClash view={{ status: "ok", hasKey: true, pairs: [] }} />);
    press();
    await waitFor(() => expect(screen.getByTestId("pair-result")).toHaveTextContent("Looked at 1 pair."));
    lookForDisagreement.mockResolvedValue({ status: "failed", message: "Nothing was saved." });
    press();
    await waitFor(() => expect(screen.getByTestId("pair-result")).toHaveTextContent("Nothing was saved."));
  });
  it("no answer: it isn't claimed either way", async () => {
    lookForDisagreement.mockRejectedValue(new Error("boom"));
    render(<PairClash view={{ status: "ok", hasKey: true, pairs: [] }} />);
    press();
    await waitFor(() => expect(screen.getByText(NO_ANSWER)).toBeTruthy());
  });
  it("no key: no button; a failed read and a missing file are said", () => {
    const { unmount } = render(<PairClash view={{ status: "ok", hasKey: false, pairs: [] }} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("link", { name: "Settings" })).toBeTruthy();
    unmount();
    const second = render(<PairClash view={{ status: "failed" }} />);
    expect(screen.getByText(FAILED_WORDS)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    second.unmount();
    render(<PairClash view={{ status: "not_set_up" }} />);
    expect(screen.getByText(NOT_SET_UP_WORDS)).toBeTruthy();
  });
});
