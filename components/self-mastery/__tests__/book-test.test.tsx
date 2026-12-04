import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BookTestCard, COUNTS_AS_REVIEW } from "../book-test-card";
import { BookTestRunner, GONE, NOT_SAVED, NOT_SHOWN } from "../book-test-runner";
import { BookTestView } from "../book-test-view";
import { START_WORDS, StartTestButton } from "../start-test-button";
import { SLOW_SAVE_TIMEOUT_MS, SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import type { BookTestState, TestQuestion } from "@/lib/self-mastery/book-test/store";

const startBookTest = vi.fn();
const answerBookTest = vi.fn();
const revealCardAnswer = vi.fn();
const push = vi.fn();
const refresh = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/test-actions", () => ({ startBookTest: (id: string) => startBookTest(id), answerBookTest: (...a: unknown[]) => answerBookTest(...a) }));
vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({ revealCardAnswer: (id: string) => revealCardAnswer(id) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const click = async (name: RegExp | string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};
/** Say how sure first, then look. */
const show = async () => {
  await click("Sure");
  await click("Show the answer");
};
let online = true;
beforeEach(() => {
  vi.clearAllMocks();
  online = true;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  startBookTest.mockResolvedValue({ status: "started" });
  answerBookTest.mockResolvedValue({ status: "saved", finished: false });
  revealCardAnswer.mockResolvedValue("Because spacing works.");
});

const card = (state: BookTestState | "failed") => render(<BookTestCard bookId="b1" test={state === "failed" ? "failed" : { state, timeZone: "UTC" }} />);
const missed = [{ lessonId: "l9", title: "Spacing" }];

describe("Final test on a book page", () => {
  it("not offered without the database file or for a book that is not ready", () => {
    for (const kind of ["not_set_up", "none"] as const) expect(card({ kind }).container).toBeEmptyDOMElement();
  });
  it("says what is still missing, and starts nothing", () => {
    card({ kind: "locked", ideas: 10, learned: 5, needed: 8, missed: [] });
    expect(screen.getByTestId("book-test")).toHaveTextContent("You have learned 5 of 10 ideas. The test opens at 8: 3 to go.");
    expect(screen.getByTestId("book-test")).toHaveTextContent("An idea counts as learned when you last rated one of its questions Good or Easy.");
    expect(screen.getByRole("link", { name: "Go to review" })).toHaveAttribute("href", "/review");
    expect(screen.queryByRole("button")).toBeNull();
    expect(startBookTest).not.toHaveBeenCalled();
  });
  it("too few ideas", () => {
    card({ kind: "too_few", ideas: 1 });
    expect(screen.getByTestId("book-test")).toHaveTextContent("This book has 1 idea with questions. A final test needs at least 3.");
  });
  it("ready: the rule in plain words, that answers count as reviews, and the wait", () => {
    card({ kind: "ready", questions: 12, missed: [] });
    expect(screen.getByTestId("book-test")).toHaveTextContent("12 questions from this book, one per idea, in random order. Answer from memory, look at the answer, then rate yourself. You pass with at least 8 in 10 rated Good or Easy.");
    expect(screen.getByTestId("book-test")).toHaveTextContent(COUNTS_AS_REVIEW);
    expect(COUNTS_AS_REVIEW).toContain("after 24 hours if enough ideas are learned then: a missed one may need reviewing first.");
    expect(screen.getByRole("button", { name: "Start the final test" })).toBeEnabled();
    expect(startBookTest).not.toHaveBeenCalled();
  });
  it("waiting: from when, why, and each missed idea as a link to its lesson", () => {
    card({ kind: "waiting", retryAt: "2026-12-04T14:05:00Z", missed });
    expect(screen.getByTestId("book-test")).toHaveTextContent("Not passed yet. You can try again from 4 Dec 2026, 14:05 if enough ideas are still learned then.");
    expect(screen.getByTestId("book-test")).toHaveTextContent("The wait is on purpose");
    expect(screen.getByRole("link", { name: "Spacing" })).toHaveAttribute("href", "/library/b1#lesson-l9");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("waiting with ideas missing: says how many, and that the missed ones are reviewed first; no bare promise", () => {
    card({ kind: "waiting", retryAt: "2026-12-04T14:05:00Z", missed, toGo: 2 });
    expect(screen.getByTestId("book-test")).toHaveTextContent("Not passed yet. From 4 Dec 2026, 14:05 you can try again, once enough ideas are learned: 2 more to go. Review the missed ones first.");
    expect(screen.getByTestId("book-test")).not.toHaveTextContent("You can try again from");
  });
  it("open and mastered", () => {
    const first = card({ kind: "open", testId: "t" });
    expect(screen.getByRole("link", { name: "Continue the test" })).toHaveAttribute("href", "/library/b1/test");
    first.unmount();
    card({ kind: "mastered", at: "2026-12-03T10:00:00Z" });
    expect(screen.getByTestId("book-mastered")).toHaveTextContent("Mastered. You passed the final test on 3 Dec 2026.");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("a failed read is said as one", () => {
    card("failed");
    expect(screen.getByTestId("book-test")).toHaveTextContent("The final test couldn't be loaded just now.");
  });
});

describe("Start", () => {
  it("one press starts and goes to the test; a second press while it runs does nothing", async () => {
    let done: (v: unknown) => void = () => {};
    startBookTest.mockReturnValue(new Promise((r) => (done = r)));
    render(<StartTestButton bookId="b1" />);
    await click("Start the final test");
    const button = screen.getByRole("button", { name: "Starting…" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    await act(async () => done({ status: "started" }));
    expect(startBookTest).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/library/b1/test");
  });
  it.each(Object.keys(START_WORDS) as (keyof typeof START_WORDS)[])("%s: plain words, nowhere to go", async (status) => {
    startBookTest.mockResolvedValue({ status });
    render(<StartTestButton bookId="b1" />);
    await click("Start the final test");
    expect(screen.getByTestId("start-test-result")).toHaveTextContent(START_WORDS[status]);
    expect(push).not.toHaveBeenCalled();
  });
  it("no answer: it can be pressed again; offline: off and says why", async () => {
    startBookTest.mockRejectedValue(new Error("network"));
    const first = render(<StartTestButton bookId="b1" />);
    await click("Start the final test");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start the final test" })).toBeEnabled();
    first.unmount();
    online = false;
    render(<StartTestButton bookId="b1" />);
    expect(screen.getByRole("button", { name: "Start the final test" })).toBeDisabled();
    expect(screen.getByText("You are offline. The test needs a connection.")).toBeInTheDocument();
  });
});

const questions: TestQuestion[] = [
  { cardId: "c1", prompt: "Why space it out?", type: "why" },
  { cardId: "c2", prompt: "Your shop is slow. What do you do?", type: "application" },
];
const runner = (answered = 3) => render(<BookTestRunner bookId="b1" testId="t1" total={5} answered={answered} questions={questions} />);
const type = (value: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value } });

describe("the running test", () => {
  it("one question; the answer is fetched only when asked for; no rating before that", async () => {
    runner();
    expect(screen.getByTestId("test-progress")).toHaveTextContent("Question 4 of 5");
    expect(screen.getByTestId("test-question")).toHaveTextContent("Why space it out?");
    expect(revealCardAnswer).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Good" })).toBeNull();
    type("because");
    await show();
    expect(revealCardAnswer).toHaveBeenCalledWith("c1");
    expect(screen.getByTestId("test-answer")).toHaveTextContent("Because spacing works.");
    expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
    expect(answerBookTest).not.toHaveBeenCalled();
    expect(within(screen.getByRole("group")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Again", "Hard", "Good", "Easy"]);
  });
  it("the answer waits until the person says how sure they are; the next question asks again", async () => {
    runner();
    const SAY = "Say how sure you are to see the answer.";
    expect(screen.getByTestId("test-runner")).toHaveTextContent(SAY);
    expect(screen.getByRole("button", { name: "Show the answer" })).toBeDisabled();
    await click("Show the answer");
    expect(revealCardAnswer).not.toHaveBeenCalled();
    await click("Guessing");
    expect(screen.getByRole("button", { name: "Guessing" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("test-runner")).not.toHaveTextContent(SAY);
    expect(revealCardAnswer).not.toHaveBeenCalled(); // saying it shows nothing by itself
    await click("Show the answer");
    expect(screen.queryByRole("group", { name: "How sure are you?" })).toBeNull(); // not changed after looking
    await click("Good");
    expect(answerBookTest).toHaveBeenLastCalledWith("t1", "c1", 3, "", expect.any(Number), "guessing");
    expect(screen.getByRole("button", { name: "Show the answer" })).toBeDisabled();
    for (const name of ["Sure", "Think so", "Guessing"]) expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "false");
  });
  it("a rating that did not save is sent again with the same sureness", async () => {
    answerBookTest.mockResolvedValueOnce({ status: "failed" });
    runner();
    await click("Think so");
    await click("Show the answer");
    await click("Good");
    await click("Good");
    expect(answerBookTest.mock.calls.map((c) => c[5])).toEqual(["think_so", "think_so"]);
  });
  it("a rating is saved, then the next question starts clean and takes the focus", async () => {
    runner();
    type("because");
    await show();
    await click("Good");
    expect(answerBookTest).toHaveBeenCalledWith("t1", "c1", 3, "because", expect.any(Number), "sure");
    expect(screen.getByTestId("test-progress")).toHaveTextContent("Question 5 of 5");
    expect(screen.getByTestId("test-question")).toHaveFocus();
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.queryByTestId("test-answer")).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });
  it("after the last one the page is read again: the server says the result", async () => {
    answerBookTest.mockResolvedValue({ status: "saved", finished: true });
    runner();
    await show();
    await click("Easy");
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/passed|mastered/i)).toBeNull();
  });
  it("while saving, no second rating", async () => {
    answerBookTest.mockReturnValue(new Promise(() => {}));
    runner();
    await show();
    await click("Good");
    for (const name of ["Again", "Hard", "Good", "Easy"]) expect(screen.getByRole("button", { name })).toBeDisabled();
    expect(screen.getByTestId("test-status")).toHaveTextContent("Saving…");
  });
  it.each([
    ["failed", () => answerBookTest.mockResolvedValue({ status: "failed" }), NOT_SAVED],
    ["gone", () => answerBookTest.mockResolvedValue({ status: "gone" }), GONE],
    ["no connection", () => answerBookTest.mockRejectedValue(new Error("network")), NOT_SAVED],
  ] as const)("%s: the question stays, with the typed answer, and it says so", async (_name, arrange, words) => {
    arrange();
    runner();
    type("because");
    await show();
    await click("Good");
    expect(screen.getByTestId("test-progress")).toHaveTextContent("Question 4 of 5");
    expect(screen.getByRole("textbox")).toHaveValue("because");
    expect(screen.getByTestId("test-runner")).toHaveTextContent(words);
    expect(screen.getByRole("button", { name: "Good" })).toBeEnabled();
  });
  it("an answer that can't be loaded is said; nothing can be rated unseen", async () => {
    revealCardAnswer.mockRejectedValue(new Error("network"));
    runner();
    await show();
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_SHOWN);
    expect(screen.queryByRole("button", { name: "Good" })).toBeNull();
  });
  it("saving is waited for as long as any ordinary save", async () => {
    vi.useFakeTimers();
    try {
      answerBookTest.mockReturnValue(new Promise(() => {}));
      runner();
      await show();
      await click("Good");
      await act(() => vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS - 1));
      expect(screen.queryByRole("alert")).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(2));
      expect(screen.getByRole("alert")).toHaveTextContent(NOT_SAVED);
      expect(SAVE_TIMEOUT_MS).toBeLessThan(SLOW_SAVE_TIMEOUT_MS);
    } finally {
      vi.useRealTimers();
    }
  });
  it("offline: nothing can be asked or saved", () => {
    online = false;
    runner();
    fireEvent.click(screen.getByRole("button", { name: "Sure" })); // so that offline is the only reason it is off
    expect(screen.getByRole("button", { name: "Show the answer" })).toBeDisabled();
    expect(screen.getByTestId("test-runner")).toHaveTextContent("You are offline.");
  });
  it("question and answer are shown as text, never as markup", async () => {
    revealCardAnswer.mockResolvedValue('<img src=x onerror="alert(1)">');
    runner();
    await show();
    expect(screen.getByTestId("test-runner").querySelector("img")).toBeNull();
  });
});

describe("the test screen", () => {
  it("opening it saves and starts nothing", () => {
    render(<BookTestView bookId="b1" timeZone="UTC" test={{ kind: "running", testId: "t1", total: 2, answered: 0, questions }} />);
    expect(startBookTest).not.toHaveBeenCalled();
    expect(answerBookTest).not.toHaveBeenCalled();
    expect(revealCardAnswer).not.toHaveBeenCalled();
  });
  it("passed", () => {
    render(<BookTestView bookId="b1" timeZone="UTC" test={{ kind: "result", passed: true, total: 10, right: 9, finishedAt: "2026-12-03T10:00:00Z", missed }} />);
    expect(screen.getByTestId("test-result")).toHaveTextContent("Passed: this book is mastered.");
    expect(screen.getByTestId("test-result")).toHaveTextContent("9 of 10 rated Good or Easy. Passing takes 8 in 10.");
    expect(screen.getByTestId("test-result")).not.toHaveTextContent("try again");
  });
  it("failed: when to come back, and the missed ideas as links", () => {
    render(<BookTestView bookId="b1" timeZone="UTC" test={{ kind: "result", passed: false, total: 10, right: 6, finishedAt: "2026-12-03T10:00:00Z", missed }} />);
    expect(screen.getByTestId("test-result")).toHaveTextContent("Not passed yet.");
    expect(screen.getByTestId("test-result")).toHaveTextContent("You can try again from 4 Dec 2026, 10:00 if enough ideas are still learned then.");
    expect(screen.getByTestId("test-result")).not.toHaveTextContent("shows the button then");
    expect(screen.getByRole("link", { name: "Spacing" })).toHaveAttribute("href", "/library/b1#lesson-l9");
  });
  it("failed with ideas missing: the result says how many have to be learned first", () => {
    render(<BookTestView bookId="b1" timeZone="UTC" test={{ kind: "result", passed: false, total: 10, right: 6, finishedAt: "2026-12-03T10:00:00Z", missed, toGo: 1 }} />);
    expect(screen.getByTestId("test-result")).toHaveTextContent("From 4 Dec 2026, 10:00 you can try again, once enough ideas are learned: 1 more to go. Review the missed ones first.");
  });
  it("nothing running, or not set up", () => {
    const first = render(<BookTestView bookId="b1" timeZone="UTC" test={{ kind: "no_test" }} />);
    expect(screen.getByText(/No test is running for this book/)).toBeInTheDocument();
    first.unmount();
    render(<BookTestView bookId="b1" timeZone="UTC" test={{ kind: "not_set_up" }} />);
    expect(screen.getByText("Final tests aren't set up on this server yet.")).toBeInTheDocument();
  });
});
