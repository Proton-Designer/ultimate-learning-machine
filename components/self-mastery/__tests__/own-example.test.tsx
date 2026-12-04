import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BLOCKER_WORDS, OwnExample } from "../own-example";
import { LessonCard } from "../lesson-card";
import { SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";

const makeOwnExample = vi.fn();
const removeOwnExample = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/story-actions", () => ({ makeLessonStory: vi.fn(), removeLessonStory: vi.fn() }));
vi.mock("@/app/(app)/library/[bookId]/example-actions", () => ({ makeOwnExample: (id: string) => makeOwnExample(id), removeOwnExample: (id: string) => removeOwnExample(id) }));
vi.mock("@/components/promotions/promote-lesson-sheet", () => ({ PromoteLessonSheet: () => null }));
vi.mock("../provenance-drill-down", () => ({ ProvenanceDrillDown: () => null }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const click = async (name: RegExp) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};
const view = (props: Partial<React.ComponentProps<typeof OwnExample>> = {}) => render(<OwnExample lessonId="l1" lessonTitle="Anchor" initial={null} hasProfile {...props} />);
let online = true;

beforeEach(() => {
  vi.clearAllMocks();
  online = true;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  makeOwnExample.mockResolvedValue({ status: "made", example: "Imagine your quote." });
  removeOwnExample.mockResolvedValue({ ok: true });
});

describe("From your world", () => {
  it("with nothing under About you, the link is part of its sentence: no box of its own that would drop to a new line", () => {
    view({ hasProfile: false });
    const link = screen.getByRole("link", { name: "About you, in Settings" });
    expect(link.closest("p")).toHaveTextContent("if you say a little about it under About you, in Settings.");
    expect(link.className).not.toMatch(/(^| )(inline-)?(flex|block|grid)( |$)|min-h-/);
  });
  it("asks nothing by itself and says what a press sends", () => {
    view();
    expect(makeOwnExample).not.toHaveBeenCalled();
    expect(screen.getByTestId("own-example")).toHaveTextContent("One request with your own AI key. It sends this lesson and what you wrote under About you.");
  });
  it("a press makes one, shown as made by AI, with make again and remove", async () => {
    view();
    await click(/^Example from my world/);
    expect(makeOwnExample).toHaveBeenCalledTimes(1);
    expect(makeOwnExample).toHaveBeenCalledWith("l1");
    expect(screen.getByTestId("own-example-text")).toHaveTextContent("Imagine your quote.");
    expect(screen.getByTestId("own-example")).toHaveTextContent("Made by your AI");
    expect(screen.getByTestId("own-example")).toHaveTextContent("It can be wrong.");
    makeOwnExample.mockResolvedValue({ status: "made", example: "Another one." });
    await click(/^Make the example again/);
    expect(screen.getByTestId("own-example-text")).toHaveTextContent("Another one.");
    await click(/^Remove the example/);
    expect(removeOwnExample).toHaveBeenCalledWith("l1");
    expect(screen.queryByTestId("own-example-text")).toBeNull();
    expect(screen.getByRole("button", { name: /^Example from my world/ })).toBeEnabled();
  });
  it("a second press while one is running does nothing", async () => {
    makeOwnExample.mockReturnValue(new Promise(() => {}));
    view();
    await click(/^Example from my world/);
    const button = screen.getByRole("button", { name: /^Example from my world/ });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Asking your AI…");
    fireEvent.click(button);
    expect(makeOwnExample).toHaveBeenCalledTimes(1);
  });
  it.each([
    ...(Object.keys(BLOCKER_WORDS) as (keyof typeof BLOCKER_WORDS)[]).map((b) => [b, { status: "blocked", blocker: b }, BLOCKER_WORDS[b]] as const),
    ["limit", { status: "limit", message: "You've reached your AI budget." }, "You've reached your AI budget."] as const,
    ["failed", { status: "failed", message: "Your AI provider didn't answer. Nothing was changed." }, "didn't answer. Nothing was changed."] as const,
  ])("%s: plain words, and a saved example stays", async (_label, result, words) => {
    makeOwnExample.mockResolvedValue(result);
    view({ initial: "The old one." });
    await click(/^Make the example again/);
    expect(screen.getByTestId("own-example-result")).toHaveTextContent(words);
    expect(screen.getByTestId("own-example-text")).toHaveTextContent("The old one.");
  });
  it("making an example is waited for the long time (the AI may take longer than an ordinary save)", async () => {
    vi.useFakeTimers();
    try {
      makeOwnExample.mockReturnValue(new Promise(() => {}));
      view();
      await click(/^Example from my world/);
      await act(() => vi.advanceTimersByTimeAsync(SLOW_SAVE_TIMEOUT_MS - 1));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("button", { name: /^Example from my world/ })).toHaveTextContent("Asking your AI…");
      await act(() => vi.advanceTimersByTimeAsync(2));
      expect(screen.getByRole("alert")).toHaveTextContent("we can't tell whether an example was made");
    } finally {
      vi.useRealTimers();
    }
  });
  it("no answer from the server: it can't tell, and says so", async () => {
    makeOwnExample.mockRejectedValue(new Error("network"));
    view();
    await click(/^Example from my world/);
    expect(screen.getByRole("alert")).toHaveTextContent("we can't tell whether an example was made");
  });
  it("a failed removal keeps the example and says so", async () => {
    removeOwnExample.mockResolvedValue({ ok: false });
    view({ initial: "Kept." });
    await click(/^Remove the example/);
    expect(screen.getByTestId("own-example-text")).toHaveTextContent("Kept.");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't remove it");
  });
  it("nothing under About you: no button, a link to write it", () => {
    view({ hasProfile: false });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("link", { name: "About you, in Settings" })).toHaveAttribute("href", "/settings#about-you");
  });
  it("About you cleared afterwards: the example stays, can be removed, not made again", () => {
    view({ hasProfile: false, initial: "Old." });
    expect(screen.getByTestId("own-example-text")).toHaveTextContent("Old.");
    expect(screen.queryByRole("button", { name: /again/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Remove the example/ })).toBeEnabled();
  });
  it("offline: the button is off and says why", () => {
    online = false;
    view();
    expect(screen.getByRole("button", { name: /^Example from my world/ })).toBeDisabled();
    expect(screen.getByTestId("own-example")).toHaveTextContent("You are offline.");
  });
  it("the AI's text is shown as text, never as markup", () => {
    view({ initial: '<img src=x onerror="alert(1)">' });
    expect(screen.getByTestId("own-example-text").querySelector("img")).toBeNull();
  });
});

const lesson = {
  id: "l1",
  title: "Anchor the price",
  coreClaim: "THE-IDEA",
  mechanism: "THE-WHY",
  actionTemplate: "THE-HOW",
  evidenceStrength: null,
  provenanceQuote: "THE-QUOTE",
  pageRef: 3,
  sourceChunkId: null,
  sectionTitle: null,
  memoryStrength: null,
  cards: [],
};

describe("the lesson reads in order", () => {
  it("why it works, the idea, the book's words, your world, how to use it", () => {
    const { container } = render(<LessonCard lesson={lesson as never} own={{ example: "THE-EXAMPLE", hasProfile: true }} />);
    const text = container.textContent!;
    const at = ["Why it works", "THE-WHY", "The idea", "THE-IDEA", "THE-QUOTE", "From your world", "THE-EXAMPLE", "How to use it", "THE-HOW"].map((s) => text.indexOf(s));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it("the story sits after how to use it; not offered or unreadable, the lesson still reads", () => {
    const full = render(<LessonCard lesson={lesson as never} story={{ story: { title: "THE-STORY", story: "Once." } }} />);
    const text = full.container.textContent!;
    expect(text.indexOf("THE-STORY")).toBeGreaterThan(text.indexOf("THE-HOW"));
    full.unmount();
    const none = render(<LessonCard lesson={lesson as never} />);
    expect(screen.queryByTestId("lesson-story")).toBeNull();
    none.unmount();
    render(<LessonCard lesson={lesson as never} story="failed" />);
    expect(screen.getByText(/story couldn't be loaded just now/)).toBeInTheDocument();
  });
  it("not offered: the lesson reads without the section", () => {
    render(<LessonCard lesson={lesson as never} />);
    expect(screen.queryByTestId("own-example")).toBeNull();
    expect(screen.getByText("THE-HOW")).toBeInTheDocument();
  });
  it("could not be loaded: says so, the lesson still reads", () => {
    render(<LessonCard lesson={lesson as never} own="failed" />);
    expect(screen.getByText(/couldn't be loaded just now/)).toBeInTheDocument();
    expect(screen.getByText("THE-HOW")).toBeInTheDocument();
  });
});
