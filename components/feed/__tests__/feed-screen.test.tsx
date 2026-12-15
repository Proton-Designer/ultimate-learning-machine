import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { FeedItem } from "@/lib/self-mastery/feed/build-feed";

const revealCardAnswer = vi.fn();
const gradeCard = vi.fn();
const startFeedSession = vi.fn();
const feedChoices = vi.fn();
vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({
  revealCardAnswer: (...a: unknown[]) => revealCardAnswer(...a),
  gradeCard: (...a: unknown[]) => gradeCard(...a),
}));
vi.mock("@/app/(app)/feed/actions", () => ({ startFeedSession: (...a: unknown[]) => startFeedSession(...a), feedChoices: (...a: unknown[]) => feedChoices(...a) }));
const hideLesson = vi.fn();
const unhideLesson = vi.fn();
vi.mock("@/app/(app)/library/hide-lesson-actions", () => ({ hideLesson: (...a: unknown[]) => hideLesson(...a), unhideLesson: (...a: unknown[]) => unhideLesson(...a) }));
let signedInBrowser = true;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: signedInBrowser ? {} : null } }) } }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

import { FeedScreen } from "../feed-screen";
import { FakeRecognizer, heard } from "@/components/shared/__tests__/fake-recognizer";

const items: FeedItem[] = [
  { kind: "lesson", id: "l1", title: "Space your practice", why: "Memory fades without a revisit.", action: "Review tomorrow, then in three days.", bookTitle: "Make It Stick" },
  { kind: "lesson", id: "l2", title: "Test yourself", why: null, action: null, bookTitle: "Make It Stick" },
  { kind: "quiz", cardId: "c1", lessonId: "l1", prompt: "Why does spacing help?" },
  { kind: "quiz", cardId: "c2", lessonId: "l2", prompt: "What is retrieval practice?" },
];

function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
  act(() => {
    window.dispatchEvent(new Event(value ? "online" : "offline"));
  });
}

beforeEach(() => {
  signedInBrowser = true;
  revealCardAnswer.mockReset().mockResolvedValue("Because forgetting makes the next recall stronger.");
  gradeCard.mockReset().mockResolvedValue({ scheduledDays: 3 });
  startFeedSession.mockReset().mockResolvedValue({ sessionId: "session-1" });
  hideLesson.mockReset().mockResolvedValue({ status: "hidden", bookId: "b1" });
  unhideLesson.mockReset().mockResolvedValue({ status: "shown", bookId: "b1" });
  Element.prototype.scrollTo = vi.fn() as never;
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 });
  setOnline(true);
});
afterEach(() => {
  setOnline(true);
});

const quizCard = (n: number) => screen.getAllByTestId("feed-quiz")[n];

describe("what the feed shows", () => {
  it("an idea moved on from is noted once, quietly; the one still on screen and a question are not", async () => {
    const fetch = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetch);
    render(<FeedScreen items={items} />);
    expect(fetch).not.toHaveBeenCalled();
    const next = screen.getByRole("button", { name: "Next card" });
    fireEvent.click(next); // leaves l1
    fireEvent.click(screen.getByRole("button", { name: "Previous card" })); // leaves l2
    fireEvent.click(next); // leaves l1 again: already noted
    fireEvent.click(next); // leaves l2 again
    fireEvent.click(next); // leaves a question
    expect(fetch.mock.calls.map((c) => [c[0], c[1].body])).toEqual([
      ["/api/feed/seen", '{"lessons":["l1"]}'],
      ["/api/feed/seen", '{"lessons":["l2"]}'],
    ]);
    expect(screen.getByTestId("feed-position")).toHaveTextContent("4 / 4");
    vi.unstubAllGlobals();
  });
  // seen in a real browser: while the smooth scroll runs, its first frames are still nearest the card being left
  const frame = (top: number) => {
    const scroller = screen.getByTestId("feed-scroller");
    scroller.scrollTop = top;
    fireEvent.scroll(scroller);
  };
  const noting = () => {
    const fetch = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetch);
    return () => fetch.mock.calls.map((c) => c[1].body);
  };
  it("one press of Next while the scroll is still under way notes only the idea left, and the position doesn't go back", () => {
    const bodies = noting();
    render(<FeedScreen items={items} />);
    fireEvent.click(screen.getByRole("button", { name: "Next card" }));
    for (const top of [40, 200]) {
      frame(top);
      expect(screen.getByTestId("feed-position")).toHaveTextContent("2 / 4");
    }
    for (const top of [420, 600]) frame(top);
    expect(screen.getByTestId("feed-position")).toHaveTextContent("2 / 4");
    expect(bodies()).toEqual(['{"lessons":["l1"]}']);
    frame(0); // arrived, so scrolling by hand is followed again
    expect(screen.getByTestId("feed-position")).toHaveTextContent("1 / 4");
    vi.unstubAllGlobals();
  });
  it.each(["touchStart", "pointerDown", "wheel"] as const)("a hand on the feed during that scroll (%s) takes over: the position follows the screen at once", (kind) => {
    render(<FeedScreen items={items} />);
    fireEvent.click(screen.getByRole("button", { name: "Next card" }));
    fireEvent[kind](screen.getByTestId("feed-scroller"));
    frame(40);
    expect(screen.getByTestId("feed-position")).toHaveTextContent("1 / 4");
  });
  it("a move to where the screen already is leaves later scrolling followed", () => {
    render(<FeedScreen items={items} />);
    const region = screen.getByRole("region", { name: "Feed" });
    fireEvent.keyDown(region, { key: "Home" }); // already on the first card: nothing will scroll
    frame(600);
    expect(screen.getByTestId("feed-position")).toHaveTextContent("2 / 4");
  });
  it("a browser with no voice is offered no auto-advance switch", () => {
    render(<FeedScreen items={items} />);
    expect(screen.queryByRole("switch")).toBeNull();
  });
  it("a shortened idea says so and links to the whole one", () => {
    render(<FeedScreen items={[{ kind: "lesson", id: "l9", title: "T", why: "First.", action: null, bookTitle: "B", bookId: "b9", shortened: true }, items[1]]} />);
    expect(screen.getByTestId("feed-lesson-short")).toHaveTextContent("Shortened for the feed.");
    expect(screen.getByRole("link", { name: "Read the whole idea" })).toHaveAttribute("href", "/library/b9#lesson-l9");
  });
  it("a whole idea says nothing of the kind", () => {
    render(<FeedScreen items={items} />);
    expect(screen.queryByTestId("feed-lesson-short")).toBeNull();
  });
  it("a card with a quote shows it under its own heading and counts its words; a card without one shows no such part", () => {
    const quoted: FeedItem = { kind: "lesson", id: "l8", title: "T", why: "First.", action: null, bookTitle: "B", quote: "word ".repeat(150).trim() };
    render(<FeedScreen items={[quoted, items[1]]} />);
    expect(screen.getAllByTestId("feed-lesson-quote")).toHaveLength(1);
    expect(screen.getByTestId("feed-lesson-quote")).toHaveTextContent(/^From the book“word .* word”$/);
    expect(screen.getAllByTestId("feed-lesson-time").map((t) => t.textContent)).toEqual(["about 1 min read", "under 1 min read"]);
  });
  it("a card with an example shows it, says the AI wrote it and counts its words; a card without one shows no such part", () => {
    const withOne: FeedItem = { kind: "lesson", id: "l8", title: "T", why: "First.", action: null, bookTitle: "B", example: "word ".repeat(350).trim() };
    render(<FeedScreen items={[withOne, items[1]]} />);
    expect(screen.getAllByTestId("feed-lesson-example")).toHaveLength(1);
    expect(screen.getByTestId("feed-lesson-example")).toHaveTextContent(/^Exampleword .* wordAn illustration written by your AI, not a quote from the book\.$/);
    expect(screen.getAllByTestId("feed-lesson-time").map((t) => t.textContent)).toEqual(["about 2 min read", "under 1 min read"]);
  });
  it("one card per idea or question, each a labelled item of the feed, in the order given", () => {
    render(<FeedScreen items={items} />);
    const region = screen.getByRole("region", { name: "Feed" });
    const listItems = within(region).getAllByRole("listitem");
    expect(listItems.map((li) => li.getAttribute("aria-label"))).toEqual(["Idea 1 of 4", "Idea 2 of 4", "Question 3 of 4", "Question 4 of 4"]);
    expect(screen.getByRole("heading", { name: "Space your practice" })).toBeTruthy();
    expect(screen.getByText("Memory fades without a revisit.")).toBeTruthy();
    expect(screen.getByText("Review tomorrow, then in three days.")).toBeTruthy();
    expect(screen.getAllByText("Make It Stick").length).toBe(2);
  });
  it("each idea says how long the words on its card take to read: title, why and what to do, at 200 a minute", () => {
    const long: FeedItem = { kind: "lesson", id: "l3", title: "word ".repeat(100).trim(), why: "word ".repeat(100).trim(), action: "word ".repeat(100).trim(), bookTitle: "word ".repeat(900).trim() };
    render(<FeedScreen items={[items[0], long, items[2]]} />);
    // 300 words on the long card: its book's name is a label and is not counted; a question card says no time
    expect(screen.getAllByTestId("feed-lesson-time").map((t) => t.textContent)).toEqual(["under 1 min read", "about 2 min read"]);
  });
  it("an idea without text for why or what to do shows only its title", () => {
    render(<FeedScreen items={[items[1]]} />);
    expect(screen.getByRole("heading", { name: "Test yourself" })).toBeTruthy();
    expect(screen.queryByText("Why it works")).toBeNull();
    expect(screen.queryByText("What to do")).toBeNull();
  });
  it("every card ends above the floating previous/next buttons, so its last button can be pressed on a small phone", () => {
    // the browser check proves it as drawn; this keeps the room from being taken away again
    render(<FeedScreen items={items} />);
    for (const li of screen.getAllByTestId("feed-item")) expect(li.className).toContain("pb-[4.5rem]");
  });
  it("nothing to show: a plain message and a way on, not a blank screen", () => {
    render(<FeedScreen items={[]} />);
    expect(screen.getByTestId("feed-empty").textContent).toMatch(/Nothing to show yet/);
    expect(screen.getByRole("link", { name: "Go to your library" }).getAttribute("href")).toBe("/library");
    expect(screen.queryByRole("region", { name: "Feed" })).toBeNull();
  });
});

describe("moving between cards earns and saves nothing", () => {
  it("scrolling, the arrow, page and end keys, and the previous/next buttons never call a server action", async () => {
    render(<FeedScreen items={items} />);
    const region = screen.getByRole("region", { name: "Feed" });
    fireEvent.scroll(region, { target: { scrollTop: 600 } });
    for (const key of ["ArrowDown", "PageDown", "ArrowUp", "PageUp", "End", "Home"]) fireEvent.keyDown(region, { key });
    fireEvent.click(screen.getByRole("button", { name: "Next card" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous card" }));
    expect(revealCardAnswer).not.toHaveBeenCalled();
    expect(gradeCard).not.toHaveBeenCalled();
    expect(startFeedSession).not.toHaveBeenCalled();
  });
  it("a card taller than the screen is read to its end before the arrow key moves on, and back to its start on the way up", () => {
    // a browser that lays the cards out: the first is 1000 tall in a 600 screen, the others one screen each
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("aria-label") === "Idea 1 of 4" ? 1000 : 600;
    });
    const by = vi.fn();
    Element.prototype.scrollBy = by as never;
    render(<FeedScreen items={items} />);
    const region = screen.getByRole("region", { name: "Feed" }) as HTMLDivElement;
    const position = () => screen.getByTestId("feed-position").textContent;
    fireEvent.keyDown(region, { key: "ArrowDown" });
    expect(by).toHaveBeenLastCalledWith(expect.objectContaining({ top: 400 }));
    expect(position()).toBe("1 / 4");
    region.scrollTop = 400; // the end of the first card is on screen
    fireEvent.scroll(region);
    expect(position()).toBe("1 / 4");
    fireEvent.keyDown(region, { key: "ArrowDown" });
    expect(Element.prototype.scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 1000 }));
    expect(position()).toBe("2 / 4");
    region.scrollTop = 1000;
    fireEvent.scroll(region);
    fireEvent.keyDown(region, { key: "ArrowUp" });
    expect(Element.prototype.scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 0 }));
    expect(position()).toBe("1 / 4");
    height.mockRestore();
  });
  it("no card has a scroll bar of its own: the feed is the only thing that scrolls", () => {
    render(<FeedScreen items={items} />);
    for (const card of [...screen.getAllByTestId("feed-lesson"), ...screen.getAllByTestId("feed-quiz")]) expect(card.className).not.toMatch(/overflow-y|max-h-/);
    for (const slide of screen.getAllByTestId("feed-item")) expect(slide.className).not.toMatch(/(^|\s)(sm:)?h-\[|overflow/);
  });
  it("the arrow keys move one card at a time, and the position follows", () => {
    render(<FeedScreen items={items} />);
    const region = screen.getByRole("region", { name: "Feed" });
    expect(screen.getByTestId("feed-position").textContent).toBe("1 / 4");
    fireEvent.keyDown(region, { key: "ArrowDown" });
    expect(Element.prototype.scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: 600 }));
    expect(screen.getByTestId("feed-position").textContent).toBe("2 / 4");
    fireEvent.keyDown(region, { key: "ArrowUp" });
    expect(screen.getByTestId("feed-position").textContent).toBe("1 / 4");
    fireEvent.keyDown(region, { key: "PageDown" });
    fireEvent.keyDown(region, { key: "PageDown" });
    fireEvent.keyDown(region, { key: "PageUp" });
    expect(screen.getByTestId("feed-position").textContent).toBe("2 / 4");
    fireEvent.keyDown(region, { key: "End" });
    expect(screen.getByTestId("feed-position").textContent).toBe("4 / 4");
    fireEvent.keyDown(region, { key: "ArrowDown" }); // already at the end: stays
    expect(screen.getByTestId("feed-position").textContent).toBe("4 / 4");
    fireEvent.keyDown(region, { key: "Home" });
    expect(screen.getByTestId("feed-position").textContent).toBe("1 / 4");
  });
  it("the arrow and page keys move one card from wherever the focus is: nothing clicked yet, or a button", () => {
    render(<FeedScreen items={items} />);
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    expect(screen.getByTestId("feed-position").textContent).toBe("2 / 4");
    fireEvent.keyDown(within(quizCard(0)).getByRole("button", { name: "Show answer" }), { key: "PageDown" });
    expect(screen.getByTestId("feed-position").textContent).toBe("3 / 4");
    fireEvent.keyDown(screen.getByRole("button", { name: "Next card" }), { key: "ArrowUp" });
    expect(screen.getByTestId("feed-position").textContent).toBe("2 / 4");
  });
  it("while typing, or with a modifier key, the arrows are left alone; so are Home and End outside the feed itself", () => {
    render(<FeedScreen items={items} />);
    fireEvent.keyDown(within(quizCard(0)).getByRole("textbox"), { key: "ArrowDown" });
    fireEvent.keyDown(document.body, { key: "ArrowDown", metaKey: true });
    fireEvent.keyDown(document.body, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(document.body, { key: "End" });
    fireEvent.keyDown(within(quizCard(0)).getByRole("button", { name: "Show answer" }), { key: "End" });
    expect(screen.getByTestId("feed-position").textContent).toBe("1 / 4");
  });
  it("a card shows the idea first, under its title, and counts its words", () => {
    const withIdea: FeedItem = { kind: "lesson", id: "l7", title: "T", idea: "word ".repeat(350).trim(), why: "First.", action: null, bookTitle: "B" };
    render(<FeedScreen items={[withIdea, items[1]]} />);
    const card = screen.getAllByTestId("feed-lesson")[0]!;
    expect([...card.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["The idea", "Why it works"]);
    expect(within(card).getByTestId("feed-lesson-time")).toHaveTextContent("about 2 min read");
  });
  it("the previous button is off on the first card, the next button on the last", () => {
    render(<FeedScreen items={items} />);
    expect((screen.getByRole("button", { name: "Previous card" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole("region", { name: "Feed" }), { key: "End" });
    expect((screen.getByRole("button", { name: "Next card" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("a question: think, show the answer, say how it went", () => {
  it("shows no answer until asked; Show answer fetches it once, then four ways to rate it", async () => {
    render(<FeedScreen items={items} />);
    const q = within(quizCard(0));
    expect(q.queryByTestId("feed-answer")).toBeNull();
    expect(q.queryByRole("button", { name: /^Good:/ })).toBeNull();
    fireEvent.click(q.getByRole("button", { name: "Sure" }));
    fireEvent.click(q.getByRole("button", { name: "Show answer" }));
    await waitFor(() => expect(q.getByTestId("feed-answer").textContent).toBe("Because forgetting makes the next recall stronger."));
    expect(revealCardAnswer).toHaveBeenCalledTimes(1);
    expect(revealCardAnswer).toHaveBeenCalledWith("c1");
    expect(q.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Again: I did not remember",
      "Hard: I remembered with effort",
      "Good: I remembered",
      "Easy: I remembered at once",
    ]);
    expect(gradeCard).not.toHaveBeenCalled(); // revealing alone saves nothing
  });
  it("rating opens today's session once and saves ONE review through the review path (gradeCard), then says so and when the card returns", async () => {
    render(<FeedScreen items={items} />);
    const q = within(quizCard(0));
    fireEvent.click(q.getByRole("button", { name: "Sure" }));
    fireEvent.click(q.getByRole("button", { name: "Show answer" }));
    await waitFor(() => q.getByTestId("feed-answer"));
    fireEvent.click(q.getByRole("button", { name: /^Good:/ }));
    await waitFor(() => expect(q.getByText(/Saved\. It counts like any other review/)).toBeTruthy());
    expect(startFeedSession).toHaveBeenCalledTimes(1);
    expect(gradeCard).toHaveBeenCalledTimes(1);
    expect(gradeCard).toHaveBeenCalledWith({ cardId: "c1", sessionId: "session-1", rating: 3, elapsedMs: expect.any(Number), answeredText: "", confidence: "sure" });
    expect(q.getByText("This card will come back in 3 days.")).toBeTruthy();
    expect(q.queryByRole("button", { name: /^Good:/ })).toBeNull(); // cannot be rated twice
  });
  it("each of the four ratings is sent as its own number", async () => {
    for (const [label, value] of [["Again", 1], ["Hard", 2], ["Good", 3], ["Easy", 4]] as const) {
      gradeCard.mockClear();
      const { unmount } = render(<FeedScreen items={[items[2]]} />);
      fireEvent.click(screen.getByRole("button", { name: "Sure" }));
      fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
      await waitFor(() => screen.getByTestId("feed-answer"));
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${label}:`) }));
      await waitFor(() => expect(gradeCard).toHaveBeenCalledTimes(1));
      expect(gradeCard.mock.calls[0][0].rating).toBe(value);
      unmount();
    }
  });
  it("the second question reuses the same session (it is opened once)", async () => {
    render(<FeedScreen items={items} />);
    for (const n of [0, 1]) {
      const q = within(quizCard(n));
      fireEvent.click(q.getByRole("button", { name: "Sure" }));
      fireEvent.click(q.getByRole("button", { name: "Show answer" }));
      await waitFor(() => q.getByTestId("feed-answer"));
      fireEvent.click(q.getByRole("button", { name: /Easy/ }));
      await waitFor(() => q.getByText(/Saved/));
    }
    expect(startFeedSession).toHaveBeenCalledTimes(1);
    expect(gradeCard.mock.calls.map((c) => c[0].sessionId)).toEqual(["session-1", "session-1"]);
  });
  it("the time spent thinking is measured from when the card was shown, and never more than ten minutes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<FeedScreen items={[items[2]]} />);
      fireEvent.click(screen.getByRole("button", { name: "Sure" }));
      fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
      await waitFor(() => screen.getByTestId("feed-answer"));
      vi.setSystemTime(Date.now() + 25 * 60 * 1000); // the card was left open for a long while
      fireEvent.click(screen.getByRole("button", { name: /^Good:/ }));
      await waitFor(() => expect(gradeCard).toHaveBeenCalledTimes(1));
      expect(gradeCard.mock.calls[0][0].elapsedMs).toBe(10 * 60 * 1000);
    } finally {
      vi.useRealTimers();
    }
  });
  it("a day or less to come back is said as today", async () => {
    gradeCard.mockResolvedValueOnce({ scheduledDays: 0 });
    render(<FeedScreen items={[items[2]]} />);
    fireEvent.click(screen.getByRole("button", { name: "Sure" }));
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    await waitFor(() => screen.getByTestId("feed-answer"));
    fireEvent.click(screen.getByRole("button", { name: /Hard/ }));
    await waitFor(() => screen.getByText("This card will come back today."));
  });
});

async function revealFirst() {
  const q = within(quizCard(0));
  fireEvent.click(q.getByRole("button", { name: "Sure" }));
  fireEvent.click(q.getByRole("button", { name: "Show answer" }));
  await waitFor(() => q.getByTestId("feed-answer"));
  return q;
}
const UNSURE = "Your answer may or may not have been saved. Check your Review screen before answering this card again.";

describe("when something goes wrong, the person is told in plain words and loses nothing", () => {
  it.each([
    ["a refusal (failed)", new Error('duplicate key value violates unique constraint "reviews_pkey"')],
    ["a dropped line (unreachable: Failed to fetch, which can come after the server saved it)", new TypeError("Failed to fetch")],
    ["a dropped line (Safari: Load failed)", new TypeError("Load failed")],
  ])("once the grade was sent, %s offers NO second try: it may have been saved, and the card points to Review", async (_name, error) => {
    gradeCard.mockRejectedValueOnce(error);
    render(<FeedScreen items={items} />);
    const q = await revealFirst();
    fireEvent.click(q.getByRole("button", { name: /^Good:/ }));
    await waitFor(() => expect(q.getByTestId("feed-message").textContent).toBe(UNSURE));
    expect(q.queryByRole("button", { name: /Good|Again|Hard|Easy/ })).toBeNull();
    expect(q.getByRole("link", { name: "Open Review" }).getAttribute("href")).toBe("/review");
    expect(q.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/duplicate key|reviews_pkey|Failed to fetch|Load failed|unchanged/);
    expect(gradeCard).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["refused", new Error("rls"), "Your answer could not be saved. Nothing was sent. Try again."],
    ["unreachable", new TypeError("Failed to fetch"), "ULM can't be reached right now. Nothing was sent. Try again in a moment."],
  ])("a session that cannot be opened (%s): nothing was sent, so the buttons come back and a second try works", async (_name, error, words) => {
    startFeedSession.mockRejectedValueOnce(error);
    render(<FeedScreen items={items} />);
    const q = await revealFirst();
    fireEvent.click(q.getByRole("button", { name: /^Good:/ }));
    await waitFor(() => expect(q.getByTestId("feed-message").textContent).toBe(words));
    expect(gradeCard).not.toHaveBeenCalled();
    fireEvent.click(q.getByRole("button", { name: /^Good:/ }));
    await waitFor(() => q.getByText(/Saved/));
    expect(startFeedSession).toHaveBeenCalledTimes(2);
    expect(gradeCard).toHaveBeenCalledTimes(1);
  });
  it("signed out while opening the session: nothing was saved, a sign-in link is offered", async () => {
    startFeedSession.mockRejectedValueOnce(new Error("Not authenticated"));
    render(<FeedScreen items={items} />);
    const q = await revealFirst();
    signedInBrowser = false;
    fireEvent.click(q.getByRole("button", { name: /^Good:/ }));
    await waitFor(() => expect(q.getByTestId("feed-message").textContent).toBe("You were signed out, so your answer wasn't saved."));
    expect(q.getByRole("link", { name: "Sign in" }).getAttribute("href")).toMatch(/^\/login/);
    expect(gradeCard).not.toHaveBeenCalled();
  });
  it("signed out after the grade was sent: it may have been saved, no second try, a sign-in link", async () => {
    gradeCard.mockRejectedValueOnce(new Error("Not authenticated"));
    render(<FeedScreen items={items} />);
    const q = await revealFirst();
    signedInBrowser = false;
    fireEvent.click(q.getByRole("button", { name: /^Good:/ }));
    await waitFor(() => expect(q.getByTestId("feed-message").textContent).toMatch(/^You were signed out\. Your answer may or may not have been saved\./));
    expect(q.getByRole("link", { name: "Sign in" }).getAttribute("href")).toMatch(/^\/login/);
    expect(q.queryByRole("button", { name: /^Good:/ })).toBeNull();
  });
  it("signed out at Show answer: nothing was saved, a sign-in link", async () => {
    revealCardAnswer.mockRejectedValueOnce(new Error("Not authenticated"));
    signedInBrowser = false;
    render(<FeedScreen items={items} />);
    const q = within(quizCard(0));
    fireEvent.click(q.getByRole("button", { name: "Sure" }));
    fireEvent.click(q.getByRole("button", { name: "Show answer" }));
    await waitFor(() => expect(q.getByTestId("feed-message").textContent).toBe("You were signed out. Nothing was saved."));
    expect(q.getByRole("link", { name: "Sign in" })).toBeTruthy();
  });
  it("a session that answers only after the screen gave up: the grade is NOT sent behind the person's back, and a second try is safe", async () => {
    let openSession: (v: { sessionId: string }) => void = () => undefined;
    startFeedSession.mockReturnValueOnce(new Promise((r) => (openSession = r)));
    render(<FeedScreen items={items} />);
    const q = await revealFirst();
    vi.useFakeTimers();
    try {
      fireEvent.click(q.getByRole("button", { name: /^Good:/ }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(25_001);
      });
      expect(q.getByTestId("feed-message").textContent).toBe("Your answer could not be saved. Nothing was sent. Try again.");
      await act(async () => {
        openSession({ sessionId: "late-session" });
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(gradeCard).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
    fireEvent.click(q.getByRole("button", { name: /Easy/ }));
    await waitFor(() => q.getByText(/Saved/));
    expect(gradeCard).toHaveBeenCalledTimes(1);
  });
  it("an answer that cannot be loaded says so and leaves Show answer to try again", async () => {
    revealCardAnswer.mockRejectedValueOnce(new Error("server"));
    render(<FeedScreen items={items} />);
    const q = within(quizCard(0));
    fireEvent.click(q.getByRole("button", { name: "Sure" }));
    fireEvent.click(q.getByRole("button", { name: "Show answer" }));
    await waitFor(() => expect(q.getByTestId("feed-message").textContent).toBe("The answer could not be loaded. Nothing was saved. Try again."));
    expect((q.getByRole("button", { name: "Show answer" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("an answer that gets no reply: it may have been saved, so it is never offered twice", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  async function rateAndWait(timeoutMs: number) {
    render(<FeedScreen items={items} />);
    const q = within(quizCard(0));
    fireEvent.click(q.getByRole("button", { name: "Sure" }));
    fireEvent.click(q.getByRole("button", { name: "Show answer" }));
    await waitFor(() => q.getByTestId("feed-answer"));
    vi.useFakeTimers();
    fireEvent.click(q.getByRole("button", { name: /^Good:/ }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(timeoutMs);
    });
    return q;
  }
  it("after the time limit the card says it may or may not have been saved, points to Review, and has no rating buttons (a second try could count it twice)", async () => {
    let resolveGrade: (v: { scheduledDays: number }) => void = () => undefined;
    gradeCard.mockReturnValueOnce(new Promise((r) => (resolveGrade = r)));
    const q = await rateAndWait(25_001);
    expect(q.getByTestId("feed-message").textContent).toMatch(/may or may not have been saved/);
    expect(q.queryByRole("button", { name: /^Good:/ })).toBeNull();
    expect(q.getByRole("link", { name: "Open Review" }).getAttribute("href")).toBe("/review");
    expect(gradeCard).toHaveBeenCalledTimes(1);
    // the reply arrives after all: the card is done after all
    await act(async () => {
      resolveGrade({ scheduledDays: 2 });
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(q.getByText(/Saved\. It counts like any other review/)).toBeTruthy();
    expect(q.queryByTestId("feed-message")?.textContent).toBe("");
  });
  it("an answer to Show answer that does not come says nothing was saved and can be asked again", async () => {
    revealCardAnswer.mockReturnValueOnce(new Promise(() => undefined));
    render(<FeedScreen items={items} />);
    vi.useFakeTimers();
    const q = within(quizCard(0));
    fireEvent.click(q.getByRole("button", { name: "Sure" }));
    fireEvent.click(q.getByRole("button", { name: "Show answer" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_001);
    });
    expect(q.getByTestId("feed-message").textContent).toBe("The answer did not load in time. Nothing was saved. Try again.");
    expect((q.getByRole("button", { name: "Show answer" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("the list stays put while the page's data refreshes", () => {
  it("after a save the page may send a list without the answered card; the screen keeps its cards and the Saved words", async () => {
    const { rerender } = render(<FeedScreen items={items} />);
    const q = within(quizCard(0));
    fireEvent.click(q.getByRole("button", { name: "Sure" }));
    fireEvent.click(q.getByRole("button", { name: "Show answer" }));
    await waitFor(() => q.getByTestId("feed-answer"));
    fireEvent.click(q.getByRole("button", { name: /^Good:/ }));
    await waitFor(() => q.getByText(/Saved/));
    rerender(<FeedScreen items={items.filter((i) => !(i.kind === "quiz" && i.cardId === "c1"))} />);
    expect(screen.getAllByTestId("feed-item")).toHaveLength(4);
    expect(within(quizCard(0)).getByText(/Saved/)).toBeTruthy();
  });
  it("each card is the containing block of its own hidden words (otherwise the page grows as tall as the feed: seen in a real browser)", () => {
    render(<FeedScreen items={items} />);
    for (const li of screen.getAllByTestId("feed-item")) expect(li.className).toMatch(/(^| )relative( |$)/);
  });
});

describe("offline after the answer is shown", () => {
  it("the rating buttons are switched off while offline (nothing is sent), and work again online", async () => {
    render(<FeedScreen items={items} />);
    const q = within(quizCard(0));
    fireEvent.click(q.getByRole("button", { name: "Sure" }));
    fireEvent.click(q.getByRole("button", { name: "Show answer" }));
    await waitFor(() => q.getByTestId("feed-answer"));
    setOnline(false);
    const gotIt = q.getByRole("button", { name: /^Good:/ }) as HTMLButtonElement;
    expect(gotIt.matches(":disabled")).toBe(true);
    fireEvent.click(gotIt);
    expect(gradeCard).not.toHaveBeenCalled();
    expect(startFeedSession).not.toHaveBeenCalled();
    expect(q.getByText("You are offline. Answering needs a connection.")).toBeTruthy();
    setOnline(true);
    expect((q.getByRole("button", { name: /^Good:/ }) as HTMLButtonElement).matches(":disabled")).toBe(false);
  });
});

describe("offline", () => {
  it("choices already on screen are switched off too", async () => {
    feedChoices.mockReset().mockResolvedValue(["Wrong one", "Right one"]);
    render(<FeedScreen items={items} />);
    fireEvent.click(within(quizCard(0)).getByRole("button", { name: "Sure" }));
    fireEvent.click(within(quizCard(0)).getByRole("button", { name: "Give me choices" }));
    const choice = await within(quizCard(0)).findByRole("button", { name: "Right one" });
    expect(choice).toBeEnabled();
    setOnline(false);
    expect(choice).toBeDisabled();
    fireEvent.click(choice);
    expect(revealCardAnswer).not.toHaveBeenCalled();
  });
  it("the ideas can still be read; answering is switched off, with a note, and comes back online", async () => {
    render(<FeedScreen items={items} />);
    fireEvent.click(within(quizCard(0)).getByRole("button", { name: "Sure" }));
    setOnline(false);
    expect(screen.getByTestId("feed-offline").textContent).toMatch(/You are offline/);
    expect(screen.getByRole("heading", { name: "Space your practice" })).toBeTruthy();
    expect((within(quizCard(0)).getByRole("button", { name: "Show answer" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(quizCard(0)).getByRole("button", { name: "Sure" }));
    fireEvent.click(within(quizCard(0)).getByRole("button", { name: "Show answer" }));
    expect(revealCardAnswer).not.toHaveBeenCalled();
    setOnline(true);
    expect(screen.queryByTestId("feed-offline")).toBeNull();
    expect((within(quizCard(0)).getByRole("button", { name: "Show answer" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("a question: an answer of one's own, typed or spoken", () => {
  const mine = (n: number) => within(quizCard(n)).getByRole("textbox", { name: "Your answer (optional)" }) as HTMLTextAreaElement;
  const speak = (n: number) => within(quizCard(n)).getByRole("button", { name: "Speak" }) as HTMLButtonElement;
  beforeEach(() => {
    FakeRecognizer.made = [];
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("typed or spoken into one box before the answer shows; saved only with the rating; the answer is not fetched by any of it", async () => {
    render(<FeedScreen items={[items[2]]} />);
    expect(FakeRecognizer.made).toHaveLength(0);
    fireEvent.change(mine(0), { target: { value: "It" } });
    fireEvent.click(speak(0));
    act(() => heard().hear("makes recall harder"));
    expect(mine(0).value).toBe("It makes recall harder");
    expect(revealCardAnswer).not.toHaveBeenCalled();
    expect(gradeCard).not.toHaveBeenCalled();
    expect(startFeedSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sure" }));
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    expect(heard().log).toEqual(["start", "abort"]);
    await waitFor(() => screen.getByTestId("feed-answer"));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Speak" })).toBeNull();
    expect(screen.getByTestId("feed-mine").textContent).toBe("It makes recall harder");
    fireEvent.click(screen.getByRole("button", { name: /^Good:/ }));
    await waitFor(() => expect(gradeCard).toHaveBeenCalledTimes(1));
    expect(gradeCard.mock.calls[0][0]).toMatchObject({ answeredText: "It makes recall harder", rating: 3 });
  });

  it("while the answer is being fetched nothing is heard and the box cannot change; a failed fetch gives both back", async () => {
    let fail: (e: Error) => void = () => {};
    revealCardAnswer.mockReturnValueOnce(new Promise((_r, j) => (fail = j)));
    render(<FeedScreen items={[items[2]]} />);
    fireEvent.change(mine(0), { target: { value: "kept" } });
    fireEvent.click(screen.getByRole("button", { name: "Sure" }));
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    expect(mine(0).disabled).toBe(true);
    expect(speak(0).disabled).toBe(true);
    await act(async () => fail(new Error("x")));
    await waitFor(() => expect(mine(0).disabled).toBe(false));
    expect(speak(0).disabled).toBe(false);
    expect(mine(0).value).toBe("kept");
  });

  it("listens only on the card in view: moving on cuts the microphone, and nothing lands on either card after", () => {
    render(<FeedScreen items={items} />);
    const scroller = screen.getByTestId("feed-scroller");
    const show = (i: number) => {
      scroller.scrollTop = i * 600;
      fireEvent.scroll(scroller);
    };
    show(2);
    expect(speak(0).disabled).toBe(false);
    expect(speak(1).disabled).toBe(true);
    fireEvent.click(speak(0));
    act(() => heard().hear("first"));
    show(3);
    expect(heard().log).toEqual(["start", "abort"]);
    act(() => heard().hear("late"));
    expect(mine(0).value).toBe("first");
    expect(mine(1).value).toBe("");
    expect(speak(0).disabled).toBe(true);
    expect(speak(1).disabled).toBe(false);
  });

  it("without speech recognition: the box alone, no button", () => {
    vi.unstubAllGlobals();
    render(<FeedScreen items={[items[2]]} />);
    expect(mine(0)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Speak" })).toBeNull();
  });

  it("the time spent thinking is still counted from when the card was shown, not from the first word", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<FeedScreen items={[items[2]]} />);
      vi.setSystemTime(Date.now() + 60_000);
      fireEvent.click(speak(0));
      act(() => heard().hear("slow"));
      fireEvent.click(screen.getByRole("button", { name: "Sure" }));
      fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
      await waitFor(() => screen.getByTestId("feed-answer"));
      fireEvent.click(screen.getByRole("button", { name: /^Good:/ }));
      await waitFor(() => expect(gradeCard).toHaveBeenCalledTimes(1));
      expect(gradeCard.mock.calls[0][0].elapsedMs).toBeGreaterThanOrEqual(60_000);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("rankings that couldn't be read", () => {
  it("are said above the feed; otherwise nothing is said about them", () => {
    const first = render(<FeedScreen items={items} />);
    expect(screen.queryByTestId("feed-rankings-failed")).toBeNull();
    first.unmount();
    render(<FeedScreen items={items} rankingsFailed />);
    expect(screen.getByTestId("feed-rankings-failed")).toHaveTextContent("Your AI rankings couldn't be loaded just now: ideas are in the usual order.");
    expect(screen.getAllByTestId("feed-lesson").length).toBeGreaterThan(0);
  });
});

describe("foundations that couldn't be read", () => {
  it("are said above the feed; otherwise nothing is said about them", () => {
    const first = render(<FeedScreen items={items} />);
    expect(screen.queryByTestId("feed-foundations-failed")).toBeNull();
    first.unmount();
    render(<FeedScreen items={items} foundationsFailed />);
    expect(screen.getByTestId("feed-foundations-failed")).toHaveTextContent("ideas may come before their foundations");
  });
});

describe("how sure, before the answer", () => {
  const button = (n: number, name: string) => within(quizCard(n)).getByRole("button", { name }) as HTMLButtonElement;
  const SAY = "Say how sure you are to see the answer.";

  it("once choices are offered an empty answer box and the speaking note make room; words already typed stay", async () => {
    feedChoices.mockReset().mockResolvedValue(["Wrong one", "Right one"]);
    render(<FeedScreen items={items} />);
    const box = (n: number) => within(quizCard(n)).queryByRole("textbox", { name: "Your answer (optional)" });
    fireEvent.change(box(1)!, { target: { value: "my own words" } });
    for (const n of [0, 1]) {
      fireEvent.click(button(n, "Give me choices"));
      await within(quizCard(n)).findByRole("button", { name: "Right one" });
    }
    expect(box(0)).toBeNull();
    expect(within(quizCard(0)).queryByText("Think of your answer first, then check it.")).not.toBeInTheDocument();
    expect(box(1)).toHaveValue("my own words");
    expect(button(0, "Show answer")).toBeInTheDocument();
  });

  it("the answer waits until it is said: Show answer and the choices are off, nothing is fetched; saying it for one question opens only that one", async () => {
    feedChoices.mockReset().mockResolvedValue(["Wrong one", "Right one"]);
    render(<FeedScreen items={items} />);
    expect(within(quizCard(0)).getByText(SAY)).toBeInTheDocument();
    for (const name of ["Sure", "Think so", "Guessing"]) expect(button(0, name)).toHaveAttribute("aria-pressed", "false");
    expect(button(0, "Show answer")).toBeDisabled();
    fireEvent.click(button(0, "Give me choices"));
    const choice = await within(quizCard(0)).findByRole("button", { name: "Right one" });
    expect(choice).toBeDisabled();
    fireEvent.click(choice);
    fireEvent.click(button(0, "Show answer"));
    expect(revealCardAnswer).not.toHaveBeenCalled();
    fireEvent.click(button(0, "Guessing"));
    expect(button(0, "Guessing")).toHaveAttribute("aria-pressed", "true");
    expect(within(quizCard(0)).queryByText(SAY)).not.toBeInTheDocument();
    expect(choice).toBeEnabled();
    expect(button(0, "Show answer")).toBeEnabled();
    expect(button(1, "Show answer")).toBeDisabled();
    expect(revealCardAnswer).not.toHaveBeenCalled(); // saying it shows nothing by itself
    expect(gradeCard).not.toHaveBeenCalled();
  });
  it.each([["Sure", "sure"], ["Think so", "think_so"], ["Guessing", "guessing"]] as const)("%s is saved with the rating, and cannot be changed once the answer shows; a try that sent nothing keeps it", async (name, value) => {
    startFeedSession.mockRejectedValueOnce(new Error("rls"));
    render(<FeedScreen items={[items[2]!]} />);
    fireEvent.click(button(0, name === "Sure" ? "Guessing" : "Sure")); // changed their mind before looking
    fireEvent.click(button(0, name));
    fireEvent.click(button(0, "Show answer"));
    await waitFor(() => screen.getByTestId("feed-answer"));
    expect(screen.queryByRole("group", { name: "How sure are you?" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Good:/ }));
    await waitFor(() => expect(screen.getByTestId("feed-message")).toHaveTextContent("Nothing was sent."));
    expect(gradeCard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Good:/ }));
    await waitFor(() => expect(gradeCard).toHaveBeenCalledTimes(1));
    expect(gradeCard.mock.calls[0][0].confidence).toBe(value);
  });
});

describe("one-tap choices", () => {
  const RIGHT = "Because forgetting makes the next recall stronger.";
  beforeEach(() => {
    feedChoices.mockReset().mockResolvedValue(["Wrong one", RIGHT, "Wrong two"]);
  });
  const ask = async () => {
    render(<FeedScreen items={items} />);
    fireEvent.click(within(quizCard(0)).getByRole("button", { name: "Give me choices" }));
    const group = within(await within(quizCard(0)).findByRole("group", { name: "Choose one answer" }));
    fireEvent.click(within(quizCard(0)).getByRole("button", { name: "Sure" }));
    return group;
  };

  it("none are asked for until the press, and a tap shows the answer without rating the card", async () => {
    const group = await ask();
    expect(feedChoices).toHaveBeenCalledTimes(1);
    expect(feedChoices).toHaveBeenCalledWith("c1", ["c2"]);
    expect(revealCardAnswer).not.toHaveBeenCalled();
    fireEvent.click(group.getByRole("button", { name: RIGHT }));
    expect(await within(quizCard(0)).findByTestId("feed-tapped")).toHaveTextContent("Right.");
    expect(gradeCard).not.toHaveBeenCalled();
    expect(within(quizCard(0)).getByRole("button", { name: /^Good/ })).toBeEnabled();
  });
  it("an answer to tap wraps and grows, also on a phone, where buttons have a fixed height", async () => {
    const group = await ask();
    for (const name of ["Wrong one", RIGHT, "Wrong two"]) expect(group.getByRole("button", { name }).className.split(" ")).toEqual(expect.arrayContaining(["whitespace-normal", "h-auto", "max-sm:h-auto"]));
  });
  it("a wrong tap says so and keeps what was chosen", async () => {
    const group = await ask();
    fireEvent.click(group.getByRole("button", { name: "Wrong one" }));
    expect(await within(quizCard(0)).findByTestId("feed-tapped")).toHaveTextContent("Not this one.You chose: Wrong one");
  });
  it("without a tap nothing is said about a choice", async () => {
    await ask();
    fireEvent.click(within(quizCard(0)).getByRole("button", { name: "Sure" }));
    fireEvent.click(within(quizCard(0)).getByRole("button", { name: "Show answer" }));
    await within(quizCard(0)).findByTestId("feed-answer");
    expect(within(quizCard(0)).queryByTestId("feed-tapped")).not.toBeInTheDocument();
  });
  it("an answer that fails to load after a tap forgets the tap", async () => {
    revealCardAnswer.mockRejectedValueOnce(new Error("x"));
    const group = await ask();
    fireEvent.click(group.getByRole("button", { name: "Wrong one" }));
    await waitFor(() => expect(within(quizCard(0)).getByTestId("feed-message")).not.toBeEmptyDOMElement());
    fireEvent.click(within(quizCard(0)).getByRole("button", { name: "Sure" }));
    fireEvent.click(within(quizCard(0)).getByRole("button", { name: "Show answer" }));
    await within(quizCard(0)).findByTestId("feed-answer");
    expect(within(quizCard(0)).queryByTestId("feed-tapped")).not.toBeInTheDocument();
  });
  it("too few other answers, and a failed load, are said; the answer can still be shown", async () => {
    feedChoices.mockResolvedValueOnce(null);
    render(<FeedScreen items={items} />);
    fireEvent.click(within(quizCard(0)).getByRole("button", { name: "Give me choices" }));
    expect(await within(quizCard(0)).findByText("No choices can be offered for this question.")).toBeInTheDocument();
    feedChoices.mockRejectedValueOnce(new Error("x"));
    fireEvent.click(within(quizCard(1)).getByRole("button", { name: "Give me choices" }));
    await waitFor(() => expect(within(quizCard(1)).getByTestId("feed-message")).toHaveTextContent(/choices could not be loaded|went wrong|try again/i));
    fireEvent.click(within(quizCard(1)).getByRole("button", { name: "Sure" }));
    expect(within(quizCard(1)).getByRole("button", { name: "Show answer" })).toBeEnabled();
  });
});

describe("auto-advance: read aloud and move on", () => {
  type Said = { text: string; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };
  let said: Said[] = [];
  const cancel = vi.fn();
  beforeEach(() => {
    said = [];
    cancel.mockClear();
    vi.useFakeTimers();
    vi.stubGlobal("SpeechSynthesisUtterance", class { onend = null; onerror = null; onboundary = null; constructor(public text: string) {} });
    vi.stubGlobal("speechSynthesis", { speak: (u: Said) => said.push(u), cancel, getVoices: () => [] });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const toggle = () => screen.getByRole("switch", { name: "Auto-advance" });
  const position = () => screen.getByTestId("feed-position").textContent;
  const words = () => screen.getByTestId("feed-auto-words").textContent;
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  /** The browser's voice ends the sentence it was last given. */
  const voiceEnds = () => act(() => said.at(-1)!.onend!());

  it("is off at first: nothing is read and nothing is said about it", () => {
    render(<FeedScreen items={items} />);
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    wait(5_000);
    expect(said).toHaveLength(0);
    expect(words()).toBe("");
  });
  it("reads the quote of a card that shows one, last, saying first that it is the book's", () => {
    render(<FeedScreen items={[{ kind: "lesson", id: "l8", title: "T", why: "First.", action: null, bookTitle: "B", quote: "The book says so." }, items[1]]} />);
    fireEvent.click(toggle());
    voiceEnds();
    voiceEnds();
    voiceEnds();
    expect(said.map((u) => u.text)).toEqual(["T.", "First.", "From the book.", "The book says so."]);
    expect(position()).toBe("1 / 2");
  });
  it("reads the idea before why it works", () => {
    render(<FeedScreen items={[{ kind: "lesson", id: "l8", title: "T", idea: "The idea itself.", why: "First.", action: null, bookTitle: "B" }, items[1]]} />);
    fireEvent.click(toggle());
    voiceEnds();
    voiceEnds();
    expect(said.map((u) => u.text)).toEqual(["T.", "The idea itself.", "First."]);
  });
  it("reads an example after the quote, saying first that the AI wrote it", () => {
    render(<FeedScreen items={[{ kind: "lesson", id: "l8", title: "T", why: "First.", action: null, bookTitle: "B", quote: "The book says so.", example: "A baker does." }, items[1]]} />);
    fireEvent.click(toggle());
    for (let i = 0; i < 5; i++) voiceEnds();
    expect(said.map((u) => u.text)).toEqual(["T.", "First.", "From the book.", "The book says so.", "An example written by your AI.", "A baker does."]);
    expect(position()).toBe("1 / 2");
  });
  it("reads the idea on screen at the press, moves on when the voice ends, reads the next, and stops at a question", () => {
    render(<FeedScreen items={items} />);
    fireEvent.click(toggle());
    expect(said.map((u) => u.text)).toEqual(["Space your practice."]);
    expect(toggle()).toHaveAttribute("aria-checked", "true");
    expect(words()).toContain("A locked phone may stop the browser voice.");
    voiceEnds();
    voiceEnds();
    expect(position()).toBe("1 / 4"); // still reading this idea
    voiceEnds();
    expect(said.map((u) => u.text)).toEqual(["Space your practice.", "Memory fades without a revisit.", "Review tomorrow, then in three days."]);
    expect(position()).toBe("2 / 4");
    wait(499);
    expect(said).toHaveLength(3);
    wait(1);
    expect(said.at(-1)!.text).toBe("Test yourself.");
    voiceEnds();
    expect(position()).toBe("3 / 4");
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    expect(words()).toBe("Auto-advance stopped at a question. It waits for you.");
    wait(60_000);
    expect(said).toHaveLength(4);
    expect(revealCardAnswer).not.toHaveBeenCalled();
    expect(gradeCard).not.toHaveBeenCalled();
  });
  it.each(["pointerDown", "touchStart", "wheel", "keyDown"] as const)("%s on the feed pauses it; a voice that ends late moves nothing", (kind) => {
    render(<FeedScreen items={items} />);
    fireEvent.click(toggle());
    cancel.mockClear();
    fireEvent[kind](screen.getByTestId("feed-scroller"), kind === "keyDown" ? { key: "a" } : {});
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    expect(words()).toBe("Auto-advance paused.");
    expect(cancel).toHaveBeenCalled();
    voiceEnds();
    wait(5_000);
    expect(said).toHaveLength(1);
    expect(position()).toBe("1 / 4");
  });
  it("the switch's own press is not taken as a pause, and a second press pauses", () => {
    render(<FeedScreen items={items} />);
    fireEvent.pointerDown(toggle());
    fireEvent.click(toggle());
    fireEvent.pointerDown(toggle());
    fireEvent.keyDown(toggle(), { key: "Enter" });
    expect(toggle()).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    expect(words()).toBe("Auto-advance paused.");
  });
  it("pressed on a question it stays off and says why; after the last idea it says so; a voice that fails is said", () => {
    const { unmount } = render(<FeedScreen items={[items[2]!]} />);
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    expect(words()).toBe("Auto-advance stopped at a question. It waits for you.");
    unmount();
    const second = render(<FeedScreen items={[items[1]!]} />);
    fireEvent.click(toggle());
    voiceEnds();
    expect(words()).toBe("That was the last card.");
    second.unmount();
    render(<FeedScreen items={[items[1]!]} />);
    fireEvent.click(toggle());
    act(() => said.at(-1)!.onerror!({ error: "synthesis-failed" }));
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    expect(words()).toBe("The browser's voice stopped, so auto-advance is off.");
  });
});

describe("Not useful: hide a lesson from the feed, with Undo", () => {
  const hideButton = () => screen.getAllByRole("button", { name: "Not useful: hide this lesson" });
  const toast = () => screen.getByTestId("feed-toast");
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("every idea has the button; a question has none", () => {
    render(<FeedScreen items={items} />);
    expect(hideButton()).toHaveLength(2);
    for (const q of screen.getAllByTestId("feed-quiz")) expect(within(q).queryByRole("button", { name: /Not useful/ })).toBeNull();
  });
  it("a tap hides the lesson, fades its card and its questions, keeps every card in place, moves on, and offers Undo", async () => {
    render(<FeedScreen items={items} />);
    fireEvent.click(hideButton()[0]!);
    await waitFor(() => expect(toast()).toHaveTextContent("Lesson hidden, with its cards."));
    expect(hideLesson).toHaveBeenCalledWith("l1");
    const listItems = within(screen.getByRole("region", { name: "Feed" })).getAllByRole("listitem");
    expect(listItems).toHaveLength(4);
    expect(listItems.map((li) => li.hasAttribute("data-hidden"))).toEqual([true, false, true, false]); // the idea and the question from its card
    expect(listItems[0]).toHaveAttribute("aria-label", "Idea 1 of 4, hidden");
    expect(screen.getByTestId("feed-position")).toHaveTextContent("2 / 4");

    fireEvent.click(within(toast()).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(toast()).toHaveTextContent("Lesson back, with its cards."));
    expect(unhideLesson).toHaveBeenCalledWith("l1");
    expect(within(screen.getByRole("region", { name: "Feed" })).getAllByRole("listitem").some((li) => li.hasAttribute("data-hidden"))).toBe(false);
    expect(within(toast()).queryByRole("button", { name: "Undo" })).toBeNull();
  });
  it("a hidden card offers Undo on itself too, after the toast is gone", async () => {
    render(<FeedScreen items={items} />);
    fireEvent.click(hideButton()[1]!);
    await waitFor(() => expect(hideLesson).toHaveBeenCalledWith("l2"));
    const undoOnCard = await screen.findByRole("button", { name: "Undo: show this lesson again" });
    fireEvent.click(undoOnCard);
    await waitFor(() => expect(unhideLesson).toHaveBeenCalledWith("l2"));
  });
  it("a failed hide brings the card back and says so, in plain words, with no Undo", async () => {
    hideLesson.mockResolvedValue({ status: "failed" });
    render(<FeedScreen items={items} />);
    fireEvent.click(hideButton()[0]!);
    await waitFor(() => expect(toast()).toHaveTextContent("Couldn't hide that lesson. Try again."));
    expect(within(toast()).queryByRole("button", { name: "Undo" })).toBeNull();
    expect(within(screen.getByRole("region", { name: "Feed" })).getAllByRole("listitem").some((li) => li.hasAttribute("data-hidden"))).toBe(false);
    expect(screen.getByTestId("feed-position")).toHaveTextContent("1 / 4");
  });
  it("an action that throws is a failure too (runSave), never a crash", async () => {
    hideLesson.mockRejectedValue(new Error("boom"));
    render(<FeedScreen items={items} />);
    fireEvent.click(hideButton()[0]!);
    await waitFor(() => expect(toast()).toHaveTextContent("Couldn't hide that lesson. Try again."));
  });
  it("a failed Undo leaves the lesson hidden and offers Undo again", async () => {
    unhideLesson.mockResolvedValue({ status: "failed" });
    render(<FeedScreen items={items} />);
    fireEvent.click(hideButton()[0]!);
    await waitFor(() => expect(toast()).toHaveTextContent("Lesson hidden"));
    fireEvent.click(within(toast()).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(toast()).toHaveTextContent("Couldn't bring that lesson back. Try again."));
    expect(within(toast()).getByRole("button", { name: "Undo" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Feed" })).getAllByRole("listitem")[0]).toHaveAttribute("data-hidden");
  });
});

describe("the animated slide", () => {
  it("each sentence of an idea is its own part, so it can come in after the one before", () => {
    render(<FeedScreen items={[{ kind: "lesson", id: "l8", title: "T", idea: "One thing. Then another.", why: null, action: null, bookTitle: "B" }]} />);
    const idea = screen.getByTestId("feed-lesson-idea");
    expect(within(idea).getByText("One thing.")).toBeInTheDocument();
    expect(within(idea).getByText("Then another.")).toBeInTheDocument();
    expect(idea).toHaveTextContent("The ideaOne thing. Then another.");
    const delays = [within(idea).getByText("One thing."), within(idea).getByText("Then another.")].map((s) => parseInt(s.style.transitionDelay, 10));
    expect(delays[1]).toBeGreaterThan(delays[0]!);
  });
  it("a card not on screen is waiting to come in; the one on screen has come in; reduced motion shows it at once", () => {
    render(<FeedScreen items={items} />);
    const [first, second] = screen.getAllByRole("heading", { level: 2 });
    expect(first!.className).toContain("opacity-100");
    expect(second!.className).toContain("opacity-0");
    expect(second!.className).toContain("motion-reduce:opacity-100");
  });
});

describe("auto-advance lights the sentence being read", () => {
  type Said = { text: string; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };
  let said: Said[] = [];
  beforeEach(() => {
    said = [];
    vi.useFakeTimers();
    vi.stubGlobal("SpeechSynthesisUtterance", class { onend = null; onerror = null; onboundary = null; constructor(public text: string) {} });
    vi.stubGlobal("speechSynthesis", { speak: (u: Said) => said.push(u), cancel: vi.fn(), getVoices: () => [] });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it("the title, then each sentence in turn; nothing is lit once it is paused", () => {
    render(<FeedScreen items={[{ kind: "lesson", id: "l8", title: "T", idea: "One thing. Then another.", why: "Why so.", action: null, bookTitle: "B" }, items[1]!]} />);
    const lit = () => [...document.querySelectorAll("[data-reading]")].map((el) => el.textContent);
    expect(lit()).toEqual([]);
    fireEvent.click(screen.getByRole("switch", { name: "Auto-advance" }));
    expect(lit()).toEqual(["T"]);
    act(() => said.at(-1)!.onend!());
    expect(lit()).toEqual(["One thing."]);
    act(() => said.at(-1)!.onend!());
    expect(lit()).toEqual(["Then another."]);
    act(() => said.at(-1)!.onend!());
    expect(lit()).toEqual(["Why so."]);
    fireEvent.pointerDown(screen.getByTestId("feed-scroller"));
    expect(lit()).toEqual([]);
  });
});
