import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_NO_ANSWER, AI_WORDS, BLOCKER_WORDS, keptOwnWords, MARK_FAILED, RecallCompare } from "../recall-compare";
import { FAILED_WORDS, NOT_REVIEW_WORDS, RecallFailed, RecallView } from "../recall-view";
import { draftKey, HIDDEN_WORDS, KEPT_WORDS, NOT_KEPT_WORDS, OUTCOME_WORDS, RecallWriter, UNKNOWN_WORDS } from "../recall-writer";
import { SAVE_MESSAGES, SAVE_TIMEOUT_MS, SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import { MAX_WRITTEN_CHARS, type Mark } from "@/lib/self-mastery/recall/rules";
import { PAST_SHOWN, type Idea, type RecallBook } from "@/lib/self-mastery/recall/store";

const finishRecall = vi.fn();
const markIdea = vi.fn();
const acceptSuggestion = vi.fn();
const suggestRecallMarks = vi.fn();
const push = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/recall/actions", () => ({
  finishRecall: (...a: unknown[]) => finishRecall(...a),
  markIdea: (...a: unknown[]) => markIdea(...a),
  acceptSuggestion: (...a: unknown[]) => acceptSuggestion(...a),
  suggestRecallMarks: (...a: unknown[]) => suggestRecallMarks(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const click = async (name: RegExp | string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const box = () => screen.getByRole("textbox", { name: "Everything you remember from this book" }) as HTMLTextAreaElement;
const done = () => screen.getByRole("button", { name: "Done: show the ideas" });
const KEY = draftKey("u", "b");
const draft = () => JSON.parse(window.localStorage.getItem(KEY) ?? "null") as { id: string; text: string } | null;

let online = true;
beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  online = true;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  finishRecall.mockResolvedValue({ status: "saved" });
  markIdea.mockResolvedValue({ ok: true });
  acceptSuggestion.mockImplementation(async (_r: string, _l: string, mark: Mark) => ({ ok: true, mark }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the writing box", () => {
  const writer = () => render(<RecallWriter userId="u" bookId="b" />);

  it("keeps what is typed on the device under this person and book, and brings it back after a reload", () => {
    const first = writer();
    type("spacing beats cramming");
    expect(draft()!.text).toBe("spacing beats cramming");
    const id = draft()!.id;
    first.unmount();
    writer();
    expect(box().value).toBe("spacing beats cramming");
    type("spacing beats cramming, and testing too");
    expect(draft()!.id).toBe(id);
    expect(screen.getByTestId("recall-kept")).toHaveTextContent(`${KEPT_WORDS} ${HIDDEN_WORDS}`);
    expect(draftKey("v", "b")).not.toBe(KEY);
    expect(draftKey("u", "c")).not.toBe(KEY);
  });

  it("emptying the box removes the kept text", () => {
    writer();
    type("x");
    type("");
    expect(draft()).toBeNull();
  });

  it("nothing to press while the box is empty or only blank", () => {
    writer();
    expect(done()).toBeDisabled();
    type("  \n ");
    expect(done()).toBeDisabled();
    type("a");
    expect(done()).toBeEnabled();
  });

  it.each(["saved", "replaced"])("Done (%s): one save under the kept id, the kept text goes, and the compare page opens", async (status) => {
    finishRecall.mockResolvedValue({ status });
    writer();
    type("all of it");
    const id = draft()!.id;
    await click("Done: show the ideas");
    expect(finishRecall).toHaveBeenCalledTimes(1);
    expect(finishRecall).toHaveBeenCalledWith("b", id, "all of it");
    expect(draft()).toBeNull();
    expect(push).toHaveBeenCalledWith(`/library/b/recall?r=${id}`);
  });

  it("cannot be pressed twice while it saves", async () => {
    finishRecall.mockReturnValue(new Promise(() => {}));
    writer();
    type("all of it");
    await click("Done: show the ideas");
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(box()).toBeDisabled();
  });

  it("a failure keeps the text, says we can't tell, and the next press uses the same id", async () => {
    finishRecall.mockResolvedValueOnce({ status: "failed" });
    writer();
    type("all of it");
    await click("Done: show the ideas");
    expect(screen.getByTestId("recall-result")).toHaveTextContent(UNKNOWN_WORDS);
    expect(box().value).toBe("all of it");
    expect(push).not.toHaveBeenCalled();
    await click("Done: show the ideas");
    expect(finishRecall.mock.calls[1]![1]).toBe(finishRecall.mock.calls[0]![1]);
  });

  it("an answer that is lost (the call throws), then Done again: the same id, so it is saved once", async () => {
    finishRecall.mockRejectedValueOnce(new Error("Failed to fetch"));
    writer();
    type("all of it");
    await click("Done: show the ideas");
    expect(screen.getByRole("alert")).toHaveTextContent(UNKNOWN_WORDS);
    await click("Done: show the ideas");
    expect(finishRecall).toHaveBeenCalledTimes(2);
    expect(finishRecall.mock.calls[1]![1]).toBe(finishRecall.mock.calls[0]![1]);
  });

  it.each([
    ["no answer", () => new Promise(() => {})],
    ["a broken connection", () => Promise.reject(new Error("Failed to fetch"))],
    ["a server error", () => Promise.reject(new Error("boom"))],
  ])("%s: the same true sentence, text and id kept", async (_name, answer) => {
    vi.useFakeTimers();
    finishRecall.mockImplementation(answer);
    writer();
    type("all of it");
    const id = draft()!.id;
    await click("Done: show the ideas");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 1);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(UNKNOWN_WORDS);
    expect(draft()).toEqual({ id, text: "all of it" });
    expect(done()).toBeEnabled();
    expect(UNKNOWN_WORDS).not.toBe(SAVE_MESSAGES.failed);
  });

  it("already saved and marked: its text was not changed; the box gets a new id so the next press saves it as new", async () => {
    finishRecall.mockResolvedValueOnce({ status: "kept" });
    writer();
    type("more");
    const id = draft()!.id;
    await click("Done: show the ideas");
    expect(screen.getByTestId("recall-result")).toHaveTextContent(OUTCOME_WORDS.kept);
    expect(box().value).toBe("more");
    expect(draft()!.id).not.toBe(id);
    expect(draft()!.text).toBe("more");
    await click("Done: show the ideas");
    expect(finishRecall.mock.calls[1]![1]).not.toBe(id);
  });

  it.each(["not_set_up", "no_book", "no_ideas", "empty", "too_long"] as const)("%s is said, and nothing is thrown away", async (status) => {
    finishRecall.mockResolvedValue({ status });
    writer();
    type("all of it");
    await click("Done: show the ideas");
    expect(screen.getByTestId("recall-result")).toHaveTextContent(OUTCOME_WORDS[status]);
    expect(draft()!.text).toBe("all of it");
    expect(push).not.toHaveBeenCalled();
    type("all of it!");
    expect(screen.getByTestId("recall-result")).toHaveTextContent("");
  });

  it("offline: writing goes on, Done waits, with words", () => {
    online = false;
    writer();
    type("on the train");
    expect(done()).toBeDisabled();
    expect(screen.getByText("You are offline. Keep writing; Done needs a connection.")).toBeInTheDocument();
    expect(draft()!.text).toBe("on the train");
  });

  it("says so when the browser keeps nothing, and still saves", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    writer();
    type("all of it");
    expect(screen.getByTestId("recall-kept")).toHaveTextContent(NOT_KEPT_WORDS);
    expect(screen.getByTestId("recall-kept")).not.toHaveTextContent(KEPT_WORDS);
    await click("Done: show the ideas");
    expect(finishRecall.mock.calls[0]![2]).toBe("all of it");
  });

  it("a broken kept value is ignored; near the limit it counts down", () => {
    window.localStorage.setItem(KEY, "{not json");
    writer();
    expect(box().value).toBe("");
    expect(screen.queryByTestId("recall-length")).toBeNull();
    type("a".repeat(MAX_WRITTEN_CHARS - 10));
    expect(screen.getByText("10 characters left.")).toBeInTheDocument();
  });

  it("a long paste is never cut: all of it stays, with how much is too much, and Done waits until it fits", () => {
    writer();
    expect(box()).not.toHaveAttribute("maxlength");
    type(`${"a".repeat(MAX_WRITTEN_CHARS)}END`);
    expect(box().value.endsWith("aEND")).toBe(true);
    expect(draft()!.text).toHaveLength(MAX_WRITTEN_CHARS + 3);
    expect(screen.getByTestId("recall-length")).toHaveTextContent(`3 characters more than one recall holds (${MAX_WRITTEN_CHARS}). Shorten it before Done; nothing is cut off by itself.`);
    expect(done()).toBeDisabled();
    type("a".repeat(MAX_WRITTEN_CHARS));
    expect(screen.getByText("0 characters left.")).toBeInTheDocument();
    expect(done()).toBeEnabled();
  });
});

const idea = (id: string, mark: Mark | null = null): Idea => ({ lessonId: id, title: `Idea ${id}`, claim: `Claim ${id}`, mark });
const compare = (ideas: Idea[], hasKey = false) => render(<RecallCompare recall={{ id: "r", bookId: "b", written: "what I wrote", madeAt: "2026-12-01T10:00:00Z", ideas }} hasKey={hasKey} />);
const group = (name: string) => screen.getByRole("region", { name });
const titles = (name: string) => within(group(name)).queryAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const press = (ideaId: string, name: string) =>
  act(async () => {
    fireEvent.click(within(screen.getByRole("group", { name: `Your mark for Idea ${ideaId}` })).getByRole("button", { name }));
  });
const counts = () => screen.getByTestId("recall-counts").textContent;

describe("comparing with the book's ideas", () => {
  it("three groups and the unmarked ones, with a link to each lesson; missed ones also to review", () => {
    compare([idea("1"), idea("2", "remembered"), idea("3", "partly"), idea("4", "missed")]);
    expect(titles("Not marked yet")).toEqual(["Idea 1"]);
    expect(titles("Remembered")).toEqual(["Idea 2"]);
    expect(titles("Partly")).toEqual(["Idea 3"]);
    expect(titles("Missed")).toEqual(["Idea 4"]);
    expect(screen.getByRole("link", { name: "Open the lesson: Idea 3" })).toHaveAttribute("href", "/library/b#lesson-3");
    expect(within(group("Missed")).getByRole("link", { name: "Go to review" })).toHaveAttribute("href", "/review");
    expect(screen.getAllByRole("link", { name: "Go to review" })).toHaveLength(1);
    expect(counts()).toBe("Remembered 1 of 4 · partly 1 · missed 1 · 1 not marked");
    expect(screen.getByTestId("recall-written")).toHaveTextContent("what I wrote");
  });

  it("all marked: no 'not marked' group and no count of it; an empty group says None", () => {
    compare([idea("1", "remembered")]);
    expect(screen.queryByRole("region", { name: "Not marked yet" })).toBeNull();
    expect(counts()).toBe("Remembered 1 of 1 · partly 0 · missed 0");
    expect(group("Missed")).toHaveTextContent("None.");
  });

  it("a mark shows only once saved, moves the idea, keeps the keyboard, and can be taken off again", async () => {
    let answer: (v: unknown) => void = () => {};
    markIdea.mockReturnValueOnce(new Promise((r) => (answer = r)));
    compare([idea("1"), idea("2")]);
    await press("1", "Partly");
    expect(markIdea).toHaveBeenCalledWith("r", "1", "partly");
    expect(titles("Not marked yet")).toEqual(["Idea 1", "Idea 2"]);
    expect(within(screen.getByRole("group", { name: "Your mark for Idea 1" })).getByRole("button", { name: "Missed" })).toBeDisabled();
    expect(within(screen.getByRole("group", { name: "Your mark for Idea 2" })).getByRole("button", { name: "Missed" })).toBeEnabled();
    await act(async () => answer({ ok: true }));
    expect(titles("Partly")).toEqual(["Idea 1"]);
    expect(document.activeElement).toBe(within(group("Partly")).getByRole("button", { name: "Partly" }));
    expect(document.activeElement).toHaveAttribute("aria-pressed", "true");
    await press("1", "Partly");
    expect(markIdea).toHaveBeenLastCalledWith("r", "1", null);
    expect(titles("Not marked yet")).toEqual(["Idea 1", "Idea 2"]);
  });

  it.each([
    ["refused", async () => ({ ok: false })],
    ["broken", async () => Promise.reject(new Error("boom"))],
    ["unreachable", async () => Promise.reject(new Error("Failed to fetch"))],
  ])("a save that is %s leaves the mark as it was, and says we can't tell", async (_name, answer) => {
    markIdea.mockImplementation(answer);
    compare([idea("1", "missed")]);
    await press("1", "Remembered");
    expect(titles("Missed")).toEqual(["Idea 1"]);
    expect(screen.getByRole("alert")).toHaveTextContent(MARK_FAILED);
  });

  it("offline: nothing can be marked, with words", () => {
    online = false;
    compare([idea("1")], true);
    for (const b of screen.getAllByRole("button")) expect(b).toBeDisabled();
    expect(screen.getByText("You are offline. Marking needs a connection.")).toBeInTheDocument();
  });

  it("without a key there is no AI button", () => {
    compare([idea("1")]);
    expect(screen.queryByRole("button", { name: /AI/ })).toBeNull();
  });
});

describe("AI suggests", () => {
  const suggested = (suggestions: Record<string, Mark>, asked = 3) => suggestRecallMarks.mockResolvedValue({ status: "suggested", suggestions, asked });
  const ask = () => click("Let AI suggest the groups (1 request)");

  it("one press, one ask; nothing is marked until accepted", async () => {
    suggested({ "1": "remembered", "2": "missed" });
    compare([idea("1"), idea("2"), idea("3")], true);
    expect(screen.getByText(AI_WORDS)).toBeInTheDocument();
    await ask();
    expect(suggestRecallMarks).toHaveBeenCalledTimes(1);
    expect(suggestRecallMarks).toHaveBeenCalledWith("b", "r");
    expect(markIdea).not.toHaveBeenCalled();
    expect(acceptSuggestion).not.toHaveBeenCalled();
    expect(titles("Not marked yet")).toEqual(["Idea 1", "Idea 2", "Idea 3"]);
    expect(screen.getAllByTestId("recall-suggestion").map((s) => s.textContent)).toEqual(["AI suggests: RememberedAccept", "AI suggests: MissedAccept"]);
    expect(screen.getByTestId("recall-ai")).toHaveTextContent("Your AI suggested a group for 2 of 3 ideas. Nothing is marked until you accept.");
    await click("Accept Missed for Idea 2");
    // accepting goes through the write that spares a mark saved meanwhile, never the plain one
    expect(acceptSuggestion).toHaveBeenCalledTimes(1);
    expect(acceptSuggestion).toHaveBeenCalledWith("r", "2", "missed");
    expect(markIdea).not.toHaveBeenCalled();
    expect(titles("Missed")).toEqual(["Idea 2"]);
    expect(screen.getAllByTestId("recall-suggestion")).toHaveLength(1);
    expect(screen.getByTestId("recall-kept-own")).toBeEmptyDOMElement();
  });

  it("accept all takes only the ideas not marked yet: the person's own marks stay", async () => {
    suggested({ "1": "remembered", "2": "missed", "3": "partly" });
    compare([idea("1"), idea("2", "remembered"), idea("3")], true);
    await ask();
    await click("Accept 2 for ideas not marked yet");
    expect(acceptSuggestion.mock.calls).toEqual([["r", "1", "remembered"], ["r", "3", "partly"]]);
    expect(markIdea).not.toHaveBeenCalled();
    expect(titles("Remembered")).toEqual(["Idea 1", "Idea 2"]);
    expect(screen.queryByRole("button", { name: /ideas not marked yet/ })).toBeNull();
    // the one that differs from the person's mark is still only offered
    expect(screen.getByTestId("recall-suggestion")).toHaveTextContent("AI suggests: Missed");
  });

  it("while accepting all, no mark can be pressed, so the loop never writes over a choice", async () => {
    let answer: (v: unknown) => void = () => {};
    acceptSuggestion.mockReturnValueOnce(new Promise((r) => (answer = r)));
    suggested({ "1": "remembered", "2": "missed" });
    compare([idea("1"), idea("2")], true);
    await ask();
    await click("Accept 2 for ideas not marked yet");
    for (const b of within(screen.getByRole("group", { name: "Your mark for Idea 2" })).getAllByRole("button")) expect(b).toBeDisabled();
    expect(screen.getByRole("button", { name: "Accept Missed for Idea 2" })).toBeDisabled();
    await act(async () => answer({ ok: true, mark: "remembered" }));
    expect(acceptSuggestion).toHaveBeenCalledTimes(2);
    expect(within(screen.getByRole("group", { name: "Your mark for Idea 2" })).getByRole("button", { name: "Partly" })).toBeEnabled();
  });

  it("accept all stops at the first save that fails, and the rest stay offered", async () => {
    acceptSuggestion.mockResolvedValueOnce({ ok: false });
    suggested({ "1": "remembered", "2": "missed" });
    compare([idea("1"), idea("2")], true);
    await ask();
    await click("Accept 2 for ideas not marked yet");
    expect(acceptSuggestion).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Accept 2 for ideas not marked yet" })).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent(MARK_FAILED);
  });

  it("a mark saved elsewhere meanwhile stays: it is shown, said and counted, and the rest are still accepted", async () => {
    acceptSuggestion.mockResolvedValueOnce({ ok: true, mark: "missed" });
    suggested({ "1": "remembered", "2": "partly", "3": "remembered" });
    compare([idea("1"), idea("2"), idea("3")], true);
    await ask();
    await click("Accept 3 for ideas not marked yet");
    expect(acceptSuggestion).toHaveBeenCalledTimes(3);
    expect(titles("Missed")).toEqual(["Idea 1"]);
    expect(titles("Remembered")).toEqual(["Idea 3"]);
    expect(screen.getByTestId("recall-kept-own")).toHaveTextContent(keptOwnWords(1));
    expect(keptOwnWords(1)).toBe("1 idea had been given another mark since this page was opened. That mark was kept.");
    expect(keptOwnWords(2)).toBe("2 ideas had been given other marks since this page was opened. Those marks were kept.");
  });

  it("one Accept of an idea marked meanwhile: the other mark is shown, said, and has the keyboard", async () => {
    acceptSuggestion.mockResolvedValueOnce({ ok: true, mark: "partly" });
    suggested({ "1": "remembered" });
    compare([idea("1")], true);
    await ask();
    await click("Accept Remembered for Idea 1");
    expect(titles("Partly")).toEqual(["Idea 1"]);
    expect(screen.getByTestId("recall-kept-own")).toHaveTextContent(keptOwnWords(1));
    expect(document.activeElement?.id).toBe("mark-1-partly");
  });

  it.each([
    [{ status: "blocked", blocker: "no_key" }, BLOCKER_WORDS.no_key],
    [{ status: "blocked", blocker: "no_recall" }, BLOCKER_WORDS.no_recall],
    [{ status: "limit", message: "Budget reached." }, "Budget reached."],
    [{ status: "failed", message: "Your AI provider didn't answer. Nothing was changed." }, "Your AI provider didn't answer. Nothing was changed."],
  ])("%o is said", async (result, words) => {
    suggestRecallMarks.mockResolvedValue(result);
    compare([idea("1")], true);
    await ask();
    expect(screen.getByTestId("recall-ai")).toHaveTextContent(words);
    expect(screen.queryByTestId("recall-suggestion")).toBeNull();
  });

  it("no answer at all: nothing marked; the button waits for the long limit first", async () => {
    vi.useFakeTimers();
    suggestRecallMarks.mockReturnValue(new Promise(() => {}));
    compare([idea("1")], true);
    await ask();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SLOW_SAVE_TIMEOUT_MS - 1000);
    });
    expect(screen.getByRole("button", { name: "Asking your AI…" })).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByTestId("recall-ai")).toHaveTextContent(AI_NO_ANSWER);
    expect(markIdea).not.toHaveBeenCalled();
  });

  it("says when only the first ideas are looked at", () => {
    compare(Array.from({ length: 151 }, (_, i) => idea(String(i))), true);
    expect(screen.getByText(/It looks at the first 150 of the 151 ideas\./)).toBeInTheDocument();
  });
});

describe("the page's words", () => {
  const book = (more: Partial<RecallBook> = {}): RecallBook => ({ bookId: "b", bookTitle: "Deep Work", available: true, ideas: 3, past: [], ...more });
  const view = (b: RecallBook, children?: React.ReactNode) => render(<RecallView book={b} userId="u" timezone="Pacific/Auckland">{children}</RecallView>);
  const past = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, madeAt: "2026-11-30T20:15:00Z", counts: { total: 5, remembered: 2, partly: 1, missed: 2, unmarked: 0 } }));

  it("box, the line that it is not a review, and earlier recalls with date in the person's time zone and count", () => {
    view(book({ past: past(1) }));
    expect(screen.getByText(NOT_REVIEW_WORDS)).toBeInTheDocument();
    expect(box()).toBeInTheDocument();
    const link = screen.getByTestId("past-recall");
    expect(link).toHaveAttribute("href", "/library/b/recall?r=r0");
    expect(link).toHaveTextContent("1 Dec 2026, 09:15");
    expect(link).toHaveTextContent("Remembered 2 of 5 · partly 1 · missed 2");
    expect(screen.queryByText(/newest/)).toBeNull();
  });

  it(`says when only the newest ${PAST_SHOWN} are listed`, () => {
    view(book({ past: past(PAST_SHOWN) }));
    expect(screen.getByText(`The newest ${PAST_SHOWN} are listed.`)).toBeInTheDocument();
  });

  it("none yet; no ideas; not set up", () => {
    view(book()).unmount();
    const empty = view(book({ ideas: 0 }));
    expect(screen.getByTestId("recall-no-ideas")).toHaveTextContent("This book has no ideas to compare with yet.");
    expect(screen.getByTestId("recall-none")).toHaveTextContent("None saved for this book yet.");
    expect(screen.queryByRole("textbox")).toBeNull();
    empty.unmount();
    view(book({ available: false }));
    expect(screen.getByText("Free recall isn't set up on this server yet.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByTestId("recall-none")).toBeNull();
  });

  it("a saved recall replaces the box and offers a new one", () => {
    view(book(), <p>compare</p>);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("link", { name: "Write a new one" })).toHaveAttribute("href", "/library/b/recall");
  });

  it("a failed read is a failure, never 'none'", () => {
    render(<RecallFailed bookId="b" />);
    expect(screen.getByRole("alert")).toHaveTextContent(FAILED_WORDS);
    expect(screen.queryByTestId("recall-none")).toBeNull();
    expect(screen.getByRole("link", { name: "Back to the book" })).toHaveAttribute("href", "/library/b");
  });
});
