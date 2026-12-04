import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_ANSWER, SIGNED_OUT, STATUS_WORDS, TwoAuthorsForm } from "../two-authors-form";
import { SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import { MAX_PROBLEM_CHARS, NOT_KEPT_WORDS, OPINION_WORDS, SENT_WORDS } from "@/lib/self-mastery/two-authors/rules";

const askBothAuthors = vi.fn();
let session: unknown = {};
vi.mock("@/app/(app)/library/concepts/two-authors/actions", () => ({ askBothAuthors: (...a: unknown[]) => askBothAuthors(...a) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session } }) } }) }));

const books = [{ bookId: "a", title: "Deep Work", author: "Cal" }, { bookId: "b", title: "Atomic", author: null }, { bookId: "c", title: "Third", author: null }];
const answered = {
  status: "answered",
  compare: "Both start small.",
  a: { bookId: "a", title: "Deep Work", answer: "Block the time.", sent: 30, total: 41, ideas: [{ lessonId: "l1", title: "Time blocks" }] },
  b: { bookId: "b", title: "Atomic", answer: "Make it easy.", sent: 4, total: 4, ideas: [] },
};
let online = true;
beforeEach(() => {
  vi.clearAllMocks();
  online = true;
  session = {};
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  askBothAuthors.mockResolvedValue(answered);
});
afterEach(() => vi.useRealTimers());

const form = (noKey = false) => render(<TwoAuthorsForm books={books} noKey={noKey} />);
const problem = () => screen.getByRole("textbox", { name: "Your problem" }) as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(problem(), { target: { value } });
const button = () => screen.getByRole("button", { name: /Ask both|Asking/ }) as HTMLButtonElement;
const press = () =>
  act(async () => {
    fireEvent.click(button());
  });

describe("the form", () => {
  it("two different books are picked to start; says what is sent, that nothing is kept and the one request; nothing is sent by opening it", () => {
    form();
    expect(screen.getByRole("combobox", { name: "First book" })).toHaveValue("a");
    expect(screen.getByRole("combobox", { name: "Second book" })).toHaveValue("b");
    expect(screen.getByRole("option", { name: "Deep Work (Cal)", selected: true })).toBeInTheDocument();
    expect(screen.getByText(`${SENT_WORDS} ${NOT_KEPT_WORDS}`)).toBeInTheDocument();
    expect(button()).toHaveTextContent("Ask both (1 AI request)");
    expect(button()).toBeDisabled();
    expect(askBothAuthors).not.toHaveBeenCalled();
  });

  it("the limit is said and nothing is cut: over it the button waits", () => {
    form();
    expect(problem()).not.toHaveAttribute("maxlength");
    type("p".repeat(MAX_PROBLEM_CHARS));
    expect(screen.getByTestId("two-length")).toHaveTextContent("0 characters left.");
    expect(button()).toBeEnabled();
    type(`${"p".repeat(MAX_PROBLEM_CHARS)}END`);
    expect(problem().value.endsWith("END")).toBe(true);
    expect(screen.getByTestId("two-length")).toHaveTextContent(`3 characters more than a problem holds (${MAX_PROBLEM_CHARS}). Shorten it; nothing is cut off by itself.`);
    expect(button()).toBeDisabled();
  });

  it("nothing to press for a blank problem, the same book twice, offline or without a key", () => {
    const view = form();
    type("   ");
    expect(button()).toBeDisabled();
    type("late");
    fireEvent.change(screen.getByRole("combobox", { name: "Second book" }), { target: { value: "a" } });
    expect(screen.getByText("Pick two different books.")).toBeInTheDocument();
    expect(button()).toBeDisabled();
    view.unmount();
    form(true);
    type("late");
    expect(button()).toBeDisabled();
  });

  it("offline: the button waits with words, and the problem can still be written", () => {
    online = false;
    form();
    type("on the train");
    expect(button()).toBeDisabled();
    expect(screen.getByText("You are offline. Asking needs a connection.")).toBeInTheDocument();
    expect(problem().value).toBe("on the train");
  });

  it("one press, one request, even pressed twice at once; the answer in two parts with the lessons named and the line between", async () => {
    let done: (v: unknown) => void = () => {};
    askBothAuthors.mockReturnValue(new Promise((r) => (done = r)));
    form();
    fireEvent.change(screen.getByRole("combobox", { name: "Second book" }), { target: { value: "c" } });
    type("We miss deadlines.");
    await act(async () => {
      fireEvent.click(button());
      fireEvent.click(button());
    });
    expect(askBothAuthors).toHaveBeenCalledExactlyOnceWith("a", "c", "We miss deadlines.");
    expect(button()).toHaveTextContent("Asking your AI…");
    expect(button()).toBeDisabled();
    expect(problem()).toBeDisabled();
    await act(async () => done(answered));
    const parts = screen.getAllByTestId("two-answer");
    expect(parts.map((p) => p.getAttribute("aria-label"))).toEqual(["Deep Work", "Atomic"]);
    expect(parts[0]).toHaveTextContent("Block the time.");
    expect(parts[0]).toHaveTextContent("30 of this book's 41 ideas were sent.");
    expect(parts[1]).toHaveTextContent("It named none of the ideas that were sent, so there is nothing to check this against.");
    expect(parts[1]).toHaveTextContent("All 4 of this book's ideas were sent.");
    expect(screen.getByRole("link", { name: "Time blocks" })).toHaveAttribute("href", "/library/a#lesson-l1");
    expect(screen.getByTestId("two-result")).toHaveTextContent("Where they agree or differ: Both start small.");
    expect(screen.getByText(OPINION_WORDS)).toBeInTheDocument();
    expect(problem().value).toBe("We miss deadlines.");
    // the answer keeps saying what it answered, also when the box changes
    type("Another thing");
    expect(screen.getByTestId("two-result")).toHaveTextContent("To: We miss deadlines.");
  });

  it.each([
    [{ status: "empty" }, STATUS_WORDS.empty],
    [{ status: "too_long" }, STATUS_WORDS.too_long],
    [{ status: "same_book" }, STATUS_WORDS.same_book],
    [{ status: "blocked", blocker: "no_book" }, STATUS_WORDS.no_book],
    [{ status: "blocked", blocker: "no_key" }, STATUS_WORDS.no_key],
    [{ status: "limit", message: "Budget reached." }, "Budget reached."],
    [{ status: "failed", message: "Your AI provider didn't answer. Your problem is still here." }, "Your AI provider didn't answer. Your problem is still here."],
  ])("%o is said, the problem stays and no answer shows; an earlier answer is gone", async (result, words) => {
    form();
    type("late");
    await press();
    expect(screen.getByTestId("two-result")).toBeInTheDocument();
    askBothAuthors.mockResolvedValue(result);
    await press();
    expect(screen.getByTestId("two-status")).toHaveTextContent(words);
    expect(screen.queryByTestId("two-result")).toBeNull();
    expect(problem().value).toBe("late");
    expect(button()).toBeEnabled();
  });

  it("no answer in time: said, after the long limit, and the next press asks again", async () => {
    vi.useFakeTimers();
    askBothAuthors.mockReturnValue(new Promise(() => {}));
    form();
    type("late");
    await press();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SLOW_SAVE_TIMEOUT_MS - 1000);
    });
    expect(button()).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByTestId("two-status")).toHaveTextContent(NO_ANSWER);
    expect(problem().value).toBe("late");
    await press();
    expect(askBothAuthors).toHaveBeenCalledTimes(2);
  });

  it.each(["boom", "Failed to fetch"])("a broken call (%s) says no answer came back", async (message) => {
    askBothAuthors.mockRejectedValue(new Error(message));
    form();
    type("late");
    await press();
    expect(screen.getByTestId("two-status")).toHaveTextContent(NO_ANSWER);
  });

  it("signed out meanwhile: said, with the way back in", async () => {
    session = null;
    askBothAuthors.mockRejectedValue(new Error("boom"));
    form();
    type("late");
    await press();
    expect(screen.getByTestId("two-status")).toHaveTextContent(SIGNED_OUT);
    expect(screen.getByRole("link", { name: /sign in/i })).toBeInTheDocument();
  });
});

describe("the answer is brought into view", () => {
  it("scrolls to it once it is there; a failure scrolls nowhere", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    form();
    type("My team misses deadlines.");
    askBothAuthors.mockResolvedValueOnce({ status: "failed", message: "no" });
    await press();
    expect(scroll).not.toHaveBeenCalled();
    await press();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(screen.getByTestId("two-result"));
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });
});
