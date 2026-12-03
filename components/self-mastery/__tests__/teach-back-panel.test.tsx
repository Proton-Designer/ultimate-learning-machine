import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GRADE_NOTE, NO_GRADE, TeachBackPanel } from "../teach-back-panel";
import { FakeRecognizer, heard } from "@/components/shared/__tests__/fake-recognizer";
import { NOT_SENT } from "@/lib/ai/not-sent";
import type { TeachableLesson, SubmitTeachBackResult } from "@/app/(app)/personal/teach-back-actions";

const getTeachableLessonsMock = vi.fn(async (..._args: unknown[]): Promise<TeachableLesson[]> => []);
const submitTeachBackMock = vi.fn(async (..._args: unknown[]): Promise<SubmitTeachBackResult> => ({ outcome: "evaluated", followUpQuestions: [], gapFeedback: "", grade: null }));
const getLessonFeedbackStateMock = vi.fn(async (..._args: unknown[]): Promise<import("@/lib/self-mastery/feedback-notes").FeedbackState> => ({ notes: [], pending: false }));
const markLessonFeedbackSeenMock = vi.fn(async (..._args: unknown[]) => {});
vi.mock("@/app/(app)/personal/teach-back-actions", () => ({
  getTeachableLessons: (...args: unknown[]) => getTeachableLessonsMock(...args),
  submitTeachBack: (...args: unknown[]) => submitTeachBackMock(...args),
  getLessonFeedbackState: (...args: unknown[]) => getLessonFeedbackStateMock(...args),
  markLessonFeedbackSeen: (...args: unknown[]) => markLessonFeedbackSeenMock(...args),
}));

describe("TeachBackPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getTeachableLessonsMock.mockResolvedValue([]);
    getLessonFeedbackStateMock.mockResolvedValue({ notes: [], pending: false });
  });

  it("renders nothing when there are no ready books", () => {
    const { container } = render(<TeachBackPanel books={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("picking a book fetches its lessons", async () => {
    getTeachableLessonsMock.mockResolvedValue([{ id: "l1", title: "Spaced repetition", coreClaim: null }]);
    const user = userEvent.setup();
    render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
    await user.click(screen.getByRole("button", { name: "Atomic Habits" }));

    await waitFor(() => expect(getTeachableLessonsMock).toHaveBeenCalledWith("b1"));
    expect(await screen.findByRole("button", { name: "Spaced repetition" })).toBeInTheDocument();
  });

  it("shows a clean empty state for a book with no teachable lessons", async () => {
    getTeachableLessonsMock.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
    await user.click(screen.getByRole("button", { name: "Atomic Habits" }));

    expect(await screen.findByText(/no lessons ready to teach back on yet/i)).toBeInTheDocument();
  });

  it("the explanation textarea only appears after picking a lesson", async () => {
    getTeachableLessonsMock.mockResolvedValue([{ id: "l1", title: "Spaced repetition", coreClaim: null }]);
    const user = userEvent.setup();
    render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
    await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
    await screen.findByRole("button", { name: "Spaced repetition" });
    expect(screen.queryByPlaceholderText(/explain this lesson/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Spaced repetition" }));
    expect(screen.getByPlaceholderText(/explain this lesson/i)).toBeInTheDocument();
  });

  it("submitting calls submitTeachBack with the lesson id and typed explanation, then shows the result", async () => {
    getTeachableLessonsMock.mockResolvedValue([{ id: "l1", title: "Spaced repetition", coreClaim: null }]);
    submitTeachBackMock.mockResolvedValue({
      outcome: "evaluated",
      grade: null,
      followUpQuestions: ["What if you review too early?"],
      gapFeedback: "You missed the retrieval-effort mechanism.",
    });
    const user = userEvent.setup();
    render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
    await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
    await user.click(await screen.findByRole("button", { name: "Spaced repetition" }));
    await user.type(screen.getByPlaceholderText(/explain this lesson/i), "My own explanation.");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(submitTeachBackMock).toHaveBeenCalledWith("l1", "My own explanation."));
    expect(await screen.findByText("You missed the retrieval-effort mechanism.")).toBeInTheDocument();
    expect(screen.getByText("What if you review too early?")).toBeInTheDocument();
  });

  it("nothing sent is said as that, with no word of a missing key, and the explanation stays", async () => {
    getTeachableLessonsMock.mockResolvedValue([{ id: "l1", title: "Spaced repetition", coreClaim: null }]);
    submitTeachBackMock.mockResolvedValue({ outcome: "not_sent" });
    const user = userEvent.setup();
    render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
    await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
    await user.click(await screen.findByRole("button", { name: "Spaced repetition" }));
    await user.type(screen.getByLabelText("Your explanation"), "My own explanation.");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByText(`${NOT_SENT} Your explanation is still here: try again.`)).toBeInTheDocument();
    expect(screen.queryByText(/add an ai key/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Your explanation")).toHaveValue("My own explanation.");
  });

  it("a non-evaluated outcome (e.g. no_key) shows its own message, not the results block", async () => {
    getTeachableLessonsMock.mockResolvedValue([{ id: "l1", title: "Spaced repetition", coreClaim: null }]);
    submitTeachBackMock.mockResolvedValue({ outcome: "no_key" });
    const user = userEvent.setup();
    render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
    await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
    await user.click(await screen.findByRole("button", { name: "Spaced repetition" }));
    await user.type(screen.getByPlaceholderText(/explain this lesson/i), "My own explanation.");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByText(/add an ai key/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open settings" })).toHaveAttribute("href", "/settings");
    expect(screen.queryByText("Gap feedback")).not.toBeInTheDocument();
  });

  it("Submit stays disabled until there's real text", async () => {
    getTeachableLessonsMock.mockResolvedValue([{ id: "l1", title: "Spaced repetition", coreClaim: null }]);
    const user = userEvent.setup();
    render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
    await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
    await user.click(await screen.findByRole("button", { name: "Spaced repetition" }));
    expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
  });

  async function pickLesson(user: ReturnType<typeof userEvent.setup>) {
    getTeachableLessonsMock.mockResolvedValue([{ id: "l1", title: "Spaced repetition", coreClaim: null }]);
    render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
    await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
    await user.click(await screen.findByRole("button", { name: "Spaced repetition" }));
  }

  it("feedback later: a queued explanation says the agent will add feedback on its next run", async () => {
    const user = userEvent.setup();
    submitTeachBackMock.mockResolvedValue({ outcome: "queued" });
    await pickLesson(user);
    await user.type(screen.getByPlaceholderText(/explain this lesson/i), "Spacing reviews out beats cramming because forgetting is gradual.");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/Your agent will add feedback on its next run/)).toBeInTheDocument();
  });

  it("picking a lesson shows feedback an agent attached earlier (with follow-up questions and its source) and marks it seen", async () => {
    const user = userEvent.setup();
    getLessonFeedbackStateMock.mockResolvedValue({
      pending: false,
      notes: [{ id: "n1", attempt: "spacing is good", feedback: "You missed why the intervals grow.", suggestedRating: null, followUpQuestions: ["What happens if you review too early?"], sourceLabel: "Written by Claude via your connector", createdAt: "2026-10-24T14:00:00Z", isNew: true }],
    });
    await pickLesson(user);
    const notes = await screen.findByTestId("agent-feedback-notes");
    expect(notes).toHaveTextContent("You missed why the intervals grow.");
    expect(notes).toHaveTextContent("What happens if you review too early?");
    expect(notes).toHaveTextContent("Written by Claude via your connector");
    await waitFor(() => expect(markLessonFeedbackSeenMock).toHaveBeenCalledWith(["n1"]));
  });

  it("a lesson with an explanation still waiting on the agent says so", async () => {
    const user = userEvent.setup();
    getLessonFeedbackStateMock.mockResolvedValue({ notes: [], pending: true });
    await pickLesson(user);
    expect(await screen.findByTestId("agent-feedback-pending")).toBeInTheDocument();
  });

  it("a failed submit (the call itself throws) keeps what was typed and says it did not go through", async () => {
    const user = userEvent.setup();
    submitTeachBackMock.mockRejectedValue(new Error("network cut"));
    await pickLesson(user);
    await user.type(screen.getByPlaceholderText(/explain this lesson/i), "Spacing reviews out beats cramming because forgetting is gradual.");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/didn't go through/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Your explanation")).toHaveValue("Spacing reviews out beats cramming because forgetting is gradual.");
    expect(screen.getByRole("button", { name: "Submit" })).toBeEnabled();
  });

  it("an evaluation that comes back unusable also keeps the typed text", async () => {
    const user = userEvent.setup();
    submitTeachBackMock.mockResolvedValue({ outcome: "parse_failed" });
    await pickLesson(user);
    await user.type(screen.getByLabelText("Your explanation"), "Spacing reviews out beats cramming because forgetting is gradual.");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/couldn't evaluate that/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Your explanation")).toHaveValue("Spacing reviews out beats cramming because forgetting is gradual.");
  });

  it("a failed lesson load says so and picking the book again retries", async () => {
    const user = userEvent.setup();
    getTeachableLessonsMock.mockRejectedValueOnce(new Error("down"));
    render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
    await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load the lessons/i);
    expect(screen.queryByText("Loading lessons…")).not.toBeInTheDocument();
    getTeachableLessonsMock.mockResolvedValue([{ id: "l1", title: "Spaced repetition", coreClaim: null }]);
    await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
    expect(await screen.findByRole("button", { name: "Spaced repetition" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("the pickers say which book and lesson are chosen", async () => {
    const user = userEvent.setup();
    await pickLesson(user);
    expect(screen.getByRole("button", { name: "Atomic Habits" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Spaced repetition" })).toHaveAttribute("aria-pressed", "true");
  });

  it("a reached monthly spend limit is said plainly, and the typed text stays", async () => {
    const user = userEvent.setup();
    submitTeachBackMock.mockResolvedValue({ outcome: "limit" });
    await pickLesson(user);
    await user.type(screen.getByLabelText("Your explanation"), "Spacing reviews out beats cramming because forgetting is gradual.");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/reached your AI spending limit for this month/)).toBeInTheDocument();
    expect(screen.getByLabelText("Your explanation")).toHaveValue("Spacing reviews out beats cramming because forgetting is gradual.");
  });

  describe("answers that arrive late belong to what was picked then, not to what is picked now", () => {
    function deferred<T>() {
      let resolve!: (v: T) => void;
      const promise = new Promise<T>((r) => { resolve = r; });
      return { promise, resolve };
    }
    const TWO_BOOKS = [{ id: "b1", title: "Atomic Habits" }, { id: "b2", title: "Deep Work" }];

    it("book A's lessons arriving after book B was picked are not shown", async () => {
      const user = userEvent.setup();
      const a = deferred<TeachableLesson[]>();
      getTeachableLessonsMock.mockImplementation(async (id: unknown) => (id === "b1" ? a.promise : [{ id: "lB", title: "Lesson of B", coreClaim: null }]));
      render(<TeachBackPanel books={TWO_BOOKS} />);
      await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
      await user.click(screen.getByRole("button", { name: "Deep Work" }));
      expect(await screen.findByRole("button", { name: "Lesson of B" })).toBeInTheDocument();
      a.resolve([{ id: "lA", title: "Lesson of A", coreClaim: null }]);
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByRole("button", { name: "Lesson of A" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Lesson of B" })).toBeInTheDocument();
    });

    it("lesson A's feedback notes arriving after lesson B was picked are not shown and are NOT marked as seen", async () => {
      const user = userEvent.setup();
      const a = deferred<import("@/lib/self-mastery/feedback-notes").FeedbackState>();
      getTeachableLessonsMock.mockResolvedValue([{ id: "lA", title: "Lesson of A", coreClaim: null }, { id: "lB", title: "Lesson of B", coreClaim: null }]);
      getLessonFeedbackStateMock.mockImplementation(async (id: unknown) => (id === "lA" ? a.promise : { notes: [], pending: false }));
      render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
      await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
      await user.click(await screen.findByRole("button", { name: "Lesson of A" }));
      await user.click(screen.getByRole("button", { name: "Lesson of B" }));
      a.resolve({ pending: false, notes: [{ id: "nA", attempt: "my try at A", feedback: "Feedback about A only.", suggestedRating: null, followUpQuestions: [], sourceLabel: null, createdAt: "2026-10-24T14:00:00Z", isNew: true }] });
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByTestId("agent-feedback-notes")).not.toBeInTheDocument();
      expect(screen.queryByText(/Feedback about A only/)).not.toBeInTheDocument();
      expect(markLessonFeedbackSeenMock).not.toHaveBeenCalled();
    });

    it("lesson A's result arriving after lesson B was picked is not shown under lesson B", async () => {
      const user = userEvent.setup();
      const a = deferred<SubmitTeachBackResult>();
      getTeachableLessonsMock.mockResolvedValue([{ id: "lA", title: "Lesson of A", coreClaim: null }, { id: "lB", title: "Lesson of B", coreClaim: null }]);
      submitTeachBackMock.mockImplementation(async () => a.promise);
      render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
      await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
      await user.click(await screen.findByRole("button", { name: "Lesson of A" }));
      await user.type(screen.getByLabelText("Your explanation"), "Spacing reviews out beats cramming because forgetting is gradual.");
      await user.click(screen.getByRole("button", { name: "Submit" }));
      await user.click(screen.getByRole("button", { name: "Lesson of B" }));
      a.resolve({ outcome: "evaluated", gapFeedback: "Gap feedback about A only.", followUpQuestions: ["A question about A?"], grade: null });
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByText(/Gap feedback about A only/)).not.toBeInTheDocument();
      expect(screen.queryByText(/A question about A/)).not.toBeInTheDocument();
      // and a result for the lesson that IS picked still shows
      submitTeachBackMock.mockResolvedValue({ outcome: "evaluated", gapFeedback: "Gap feedback about B.", followUpQuestions: [], grade: null });
      await user.type(screen.getByLabelText("Your explanation"), "My own words about the second lesson, in two sentences. Here is the second one.");
      await user.click(screen.getByRole("button", { name: "Submit" }));
      expect(await screen.findByText(/Gap feedback about B/)).toBeInTheDocument();
    });
  });

  describe("speaking the explanation", () => {
    const lessons = [{ id: "l1", title: "Spaced repetition", coreClaim: null }, { id: "l2", title: "Testing", coreClaim: null }];
    const openLesson = async () => {
      getTeachableLessonsMock.mockResolvedValue(lessons);
      const user = userEvent.setup();
      render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
      await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
      await user.click(await screen.findByRole("button", { name: "Spaced repetition" }));
      return user;
    };
    const box = () => screen.getByRole("textbox", { name: "Your explanation" }) as HTMLTextAreaElement;
    beforeEach(() => {
      FakeRecognizer.made = [];
      vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
    });
    afterEach(() => vi.unstubAllGlobals());

    it("words go into the same box; nothing is sent until Submit, which cuts the microphone", async () => {
      const user = await openLesson();
      expect(FakeRecognizer.made).toHaveLength(0);
      await user.type(box(), "It means");
      await user.click(screen.getByRole("button", { name: "Speak" }));
      act(() => heard().hear("reviewing later, not all at once"));
      expect(box().value).toBe("It means reviewing later, not all at once");
      expect(submitTeachBackMock).not.toHaveBeenCalled();
      let done: (v: SubmitTeachBackResult) => void = () => {};
      submitTeachBackMock.mockReturnValueOnce(new Promise((r) => (done = r)));
      await user.click(screen.getByRole("button", { name: "Submit" }));
      expect(heard().log).toEqual(["start", "abort"]);
      expect(screen.getByRole("button", { name: "Speak" })).toBeDisabled();
      await act(async () => done({ outcome: "too_short" }));
      expect(submitTeachBackMock).toHaveBeenCalledWith("l1", "It means reviewing later, not all at once");
    });

    it("picking another lesson cuts the microphone, and nothing heard later lands in its box", async () => {
      const user = await openLesson();
      await user.click(screen.getByRole("button", { name: "Speak" }));
      await user.click(screen.getByRole("button", { name: "Testing" }));
      expect(heard().log).toEqual(["start", "abort"]);
      act(() => heard().hear("late"));
      expect(box().value).toBe("");
    });

    it("the limit holds: a phrase that does not fit is said and not cut; a longer typed text is not sent", async () => {
      const user = await openLesson();
      fireEvent.change(box(), { target: { value: "a".repeat(3995) } });
      await user.click(screen.getByRole("button", { name: "Speak" }));
      act(() => heard().hear("too much"));
      expect(box().value).toHaveLength(3995);
      expect(screen.getByTestId("speak-status")).toHaveTextContent("The box holds 4000 characters, so this wasn't added: “too much”");
      fireEvent.change(box(), { target: { value: "a".repeat(4000) } });
      expect(screen.getByRole("button", { name: "Submit" })).toBeEnabled();
      expect(screen.queryByTestId("explanation-over")).toBeNull();
      fireEvent.change(box(), { target: { value: `${"a".repeat(4000)}bc` } });
      expect(screen.getByTestId("explanation-over")).toHaveTextContent("2 characters more than can be sent (4000). Shorten it; nothing is cut off by itself.");
      expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
    });
  });

  async function submitted(grade: Extract<SubmitTeachBackResult, { outcome: "evaluated" }>["grade"]) {
    getTeachableLessonsMock.mockResolvedValue([{ id: "l1", title: "Spacing", coreClaim: null }]);
    submitTeachBackMock.mockResolvedValue({ outcome: "evaluated", followUpQuestions: ["Why does it work?"], gapFeedback: "Missed the mechanism.", grade });
    const user = userEvent.setup();
    render(<TeachBackPanel books={[{ id: "b1", title: "Atomic Habits" }]} />);
    await user.click(screen.getByRole("button", { name: "Atomic Habits" }));
    await user.click(await screen.findByRole("button", { name: "Spacing" }));
    await user.type(screen.getByLabelText("Your explanation"), "My own explanation of spacing, long enough.");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    await screen.findByText("Missed the mechanism.");
    return user;
  }

  it.each<["got_it" | "almost" | "not_yet", string]>([["got_it", "Got it"], ["almost", "Almost"], ["not_yet", "Not yet"]])("shows the grade %s above the gaps, with why, said to be the AI's opinion that changes nothing", async (mark, words) => {
    await submitted({ mark, why: "The mechanism is missing." });
    const grade = screen.getByTestId("ai-grade");
    expect(grade).toHaveTextContent(`AI's grade: ${words}The mechanism is missing.${GRADE_NOTE}`);
    expect(GRADE_NOTE).toBe("This is your AI's opinion and can be wrong. The grade isn't saved and changes no review date or score.");
    expect(grade.compareDocumentPosition(screen.getByText("Gap feedback")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId("ai-no-grade")).toBeNull();
    expect(submitTeachBackMock).toHaveBeenCalledTimes(1);
  });

  it("no grade could be read: said, the feedback is there as before, and no grade word appears", async () => {
    await submitted(null);
    expect(screen.getByTestId("ai-no-grade")).toHaveTextContent(NO_GRADE);
    expect(screen.queryByTestId("ai-grade")).toBeNull();
    expect(screen.queryByText(/Got it|Almost|Not yet|AI's grade/)).toBeNull();
    expect(screen.getByText("Why does it work?")).toBeInTheDocument();
  });

  it("another lesson picked: the earlier grade is gone", async () => {
    getTeachableLessonsMock.mockResolvedValue([{ id: "l1", title: "Spacing", coreClaim: null }]);
    const user = await submitted({ mark: "got_it", why: "All there." });
    await user.click(screen.getByRole("button", { name: "Spacing" }));
    expect(screen.queryByTestId("ai-grade")).toBeNull();
  });
});
