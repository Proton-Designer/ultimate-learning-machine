import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const action = vi.hoisted(() => vi.fn());
vi.mock("@/app/(app)/library/scenario-actions", () => ({ writeScenarioQuestions: action }));

import { ABOUT_SENT_WORDS, describeRun, ScenarioWriter } from "../scenario-writer";
import { SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";

const message = () => screen.getByTestId("scenario-writer-message");
const press = () => fireEvent.click(screen.getByTestId("scenario-writer-button"));
const ran = (over: Partial<{ written: number; rejected: number; left: number; stopped: string | null }> = {}) => ({ status: "ran" as const, written: 0, rejected: 0, left: 0, stopped: null, ...over }) as Parameters<typeof describeRun>[0];

// braces matter: a function returned from beforeEach would be run again after the test as its clean-up
beforeEach(() => {
  action.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("the offer on the book page", () => {
  it("says before anything happens that it uses the person's own AI key, and how many requests", () => {
    render(<ScenarioWriter bookId="b1" missing={12} />);
    expect(screen.getByTestId("scenario-writer")).toHaveTextContent("12 ideas in this book have no scenario question");
    expect(screen.getByTestId("scenario-writer")).toHaveTextContent("uses your own AI key: up to 5 AI requests now, counted against your monthly spending limit");
    expect(action).not.toHaveBeenCalled();
  });

  it.each(["sent", "unknown"] as const)("says that About you goes with the request (%s), next to the same cost words", (about) => {
    render(<ScenarioWriter bookId="b1" missing={12} about={about} />);
    expect(screen.getByTestId("scenario-writer")).toHaveTextContent(`counted against your monthly spending limit. ${ABOUT_SENT_WORDS[about]}`);
    expect(ABOUT_SENT_WORDS[about]).toMatch(/About you.*is sent/);
  });

  it("nothing under About you: nothing is said about it", () => {
    render(<ScenarioWriter bookId="b1" missing={12} />);
    expect(screen.getByTestId("scenario-writer")).not.toHaveTextContent("About you");
  });

  it("one idea: one request, in the singular", () => {
    render(<ScenarioWriter bookId="b1" missing={1} />);
    expect(screen.getByTestId("scenario-writer")).toHaveTextContent("1 idea in this book has no scenario question");
    expect(screen.getByTestId("scenario-writer")).toHaveTextContent("up to 1 AI request now");
  });

  it("nothing missing: nothing shown", () => {
    const { container } = render(<ScenarioWriter bookId="b1" missing={0} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("while writing the button is off and says so; afterwards the result is said, also when the page no longer has anything missing", async () => {
    let finish!: (v: unknown) => void;
    action.mockReturnValue(new Promise((r) => (finish = r)));
    const view = render(<ScenarioWriter bookId="b1" missing={1} />);
    press();
    await waitFor(() => expect(screen.getByTestId("scenario-writer-button")).toBeDisabled());
    expect(screen.getByTestId("scenario-writer-button")).toHaveTextContent("Writing...");
    expect(action).toHaveBeenCalledWith("b1");
    finish(ran({ written: 1 }));
    await waitFor(() => expect(message()).toHaveTextContent("Wrote 1 scenario question."));
    view.rerender(<ScenarioWriter bookId="b1" missing={0} />);
    expect(message()).toHaveTextContent("after you do well on that idea's recall and why questions");
    expect(screen.queryByTestId("scenario-writer-button")).toBeNull();
  });

  it("no key: plain words and a way to Settings", async () => {
    action.mockResolvedValue(ran({ stopped: "no_key", left: 2 }));
    render(<ScenarioWriter bookId="b1" missing={2} />);
    press();
    await waitFor(() => expect(message()).toHaveTextContent("needs your own AI key"));
    expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings");
  });

  it("offline: nothing is sent", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    render(<ScenarioWriter bookId="b1" missing={2} />);
    press();
    expect(message()).toHaveTextContent("You're offline");
    expect(action).not.toHaveBeenCalled();
  });

  it("the call fails: says so as a problem, and the button works again", async () => {
    action.mockImplementation(async () => {
      throw new Error("Failed to fetch");
    });
    render(<ScenarioWriter bookId="b1" missing={2} />);
    press();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("ULM can't be reached right now. Some questions may not have been written."));
    expect(screen.getByTestId("scenario-writer-button")).toBeEnabled();
  });

  it("no answer within the long limit: says some may have been written, never that they were; a late answer is then shown", async () => {
    vi.useFakeTimers();
    try {
      let finish!: (v: unknown) => void;
      action.mockReturnValue(new Promise((r) => (finish = r)));
      render(<ScenarioWriter bookId="b1" missing={2} />);
      press();
      await act(() => vi.advanceTimersByTimeAsync(SLOW_SAVE_TIMEOUT_MS - 1000));
      expect(screen.queryByRole("alert")).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(2000));
      expect(screen.getByRole("alert")).toHaveTextContent("didn't answer in time. Some questions may have been written");
      await act(async () => finish(ran({ written: 2 })));
      expect(message()).toHaveTextContent("Wrote 2 scenario questions.");
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what each outcome says", () => {
  it.each<[Parameters<typeof describeRun>[0], RegExp]>([
    [{ status: "error" }, /^That didn't work/],
    [{ status: "nothing" }, /Every idea in this book/],
    [ran({ written: 2, stopped: "limit", left: 3 }), /^Wrote 2 scenario questions\. Stopped: this would go over your monthly AI spending limit/],
    [ran({ stopped: "unavailable", left: 3 }), /^Your AI provider didn't answer/],
    [ran({ written: 1, stopped: "not_sent", left: 3 }), /^Wrote 1 scenario question\. Stopped: ULM couldn't read your AI settings or spending record just now, so a request wasn't sent to your AI\. Try again\.$/],
    [ran({ stopped: "save_failed", left: 3 }), /^A question couldn't be saved/],
    [ran({ written: 3, rejected: 1, left: 4 }), /Wrote 3 scenario questions\. One answer from the AI didn't pass the checks and was not saved\. 4 ideas still without one\./],
    [ran({ rejected: 2, left: 2 }), /^2 answers from the AI didn't pass the checks and were not saved\. 2 ideas still without one\./],
  ])("%j", (run, words) => {
    expect(describeRun(run)).toMatch(words);
  });

  it("a run that stopped early never claims the questions are coming", () => {
    expect(describeRun(ran({ stopped: "unavailable", left: 3 }))).not.toMatch(/appears in review/);
  });
});
