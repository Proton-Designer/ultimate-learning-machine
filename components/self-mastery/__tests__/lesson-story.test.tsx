import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BLOCKER_WORDS, LessonStory } from "../lesson-story";
import { SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";

const makeLessonStory = vi.fn();
const removeLessonStory = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/story-actions", () => ({ makeLessonStory: (id: string) => makeLessonStory(id), removeLessonStory: (id: string) => removeLessonStory(id) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const click = async (name: RegExp) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};
const view = (initial: { title: string; story: string } | null = null) => render(<LessonStory lessonId="l1" lessonTitle="Spacing" initial={initial} />);
let online = true;

beforeEach(() => {
  vi.clearAllMocks();
  online = true;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  makeLessonStory.mockResolvedValue({ status: "made", story: { title: "Maya waits", story: "First.\n\nSecond." } });
  removeLessonStory.mockResolvedValue({ ok: true });
});

describe("a lesson's story", () => {
  it("asks nothing by itself and says what a press sends and that listening is free", () => {
    view();
    expect(makeLessonStory).not.toHaveBeenCalled();
    expect(screen.getByTestId("lesson-story")).toHaveTextContent("One request with your own AI key. It sends this lesson only. Listening is free");
  });
  it("a press makes one: readable, marked as made by AI, with listen, make again and remove", async () => {
    view();
    await click(/^Make a story/);
    expect(makeLessonStory).toHaveBeenCalledWith("l1");
    expect(screen.getByText("Maya waits")).toBeInTheDocument();
    expect(screen.getByTestId("story-text").querySelectorAll("p")).toHaveLength(2);
    expect(screen.getByTestId("lesson-story")).toHaveTextContent("Made by your AI. The story is invented and can be wrong.");
    expect(screen.getByRole("link", { name: "Listen in Stories" })).toHaveAttribute("href", "/library/stories#story-l1");
    await click(/^Remove the story/);
    expect(removeLessonStory).toHaveBeenCalledWith("l1");
    expect(screen.queryByTestId("story-text")).toBeNull();
  });
  it("a second press while one is running does nothing", async () => {
    makeLessonStory.mockReturnValue(new Promise(() => {}));
    view();
    await click(/^Make a story/);
    const button = screen.getByRole("button", { name: /^Make a story/ });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Writing the story…");
    fireEvent.click(button);
    expect(makeLessonStory).toHaveBeenCalledTimes(1);
  });
  it.each([
    ...(Object.keys(BLOCKER_WORDS) as (keyof typeof BLOCKER_WORDS)[]).map((b) => [b, { status: "blocked", blocker: b }, BLOCKER_WORDS[b]] as const),
    ["limit", { status: "limit", message: "Budget reached." }, "Budget reached."] as const,
    ["failed", { status: "failed", message: "Your AI provider didn't answer. Nothing was changed." }, "Nothing was changed."] as const,
  ])("%s: plain words, the old story stays", async (_label, result, words) => {
    makeLessonStory.mockResolvedValue(result);
    view({ title: "Old", story: "Old text." });
    await click(/^Make the story again/);
    expect(screen.getByTestId("lesson-story-result")).toHaveTextContent(words);
    expect(screen.getByTestId("story-text")).toHaveTextContent("Old text.");
  });
  it("no answer from the server: it can't tell", async () => {
    makeLessonStory.mockRejectedValue(new Error("network"));
    view();
    await click(/^Make a story/);
    expect(screen.getByRole("alert")).toHaveTextContent("we can't tell whether a story was made");
  });
  it("making a story is waited for the long time (the AI may take longer than an ordinary save)", async () => {
    vi.useFakeTimers();
    try {
      makeLessonStory.mockReturnValue(new Promise(() => {}));
      view();
      await click(/^Make a story/);
      await act(() => vi.advanceTimersByTimeAsync(SLOW_SAVE_TIMEOUT_MS - 1));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("button", { name: /^Make a story/ })).toHaveTextContent("Writing the story…");
      await act(() => vi.advanceTimersByTimeAsync(2));
      expect(screen.getByRole("alert")).toHaveTextContent("we can't tell whether a story was made");
    } finally {
      vi.useRealTimers();
    }
  });
  it("a failed removal keeps the story and says so", async () => {
    removeLessonStory.mockResolvedValue({ ok: false });
    view({ title: "Old", story: "Old text." });
    await click(/^Remove the story/);
    expect(screen.getByTestId("story-text")).toHaveTextContent("Old text.");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't remove it");
  });
  it("offline: the button is off and says why", () => {
    online = false;
    view();
    expect(screen.getByRole("button", { name: /^Make a story/ })).toBeDisabled();
    expect(screen.getByTestId("lesson-story")).toHaveTextContent("You are offline.");
  });
  it("story text is shown as text, never as markup", () => {
    view({ title: "<b>t</b>", story: '<img src=x onerror="alert(1)">' });
    expect(screen.getByTestId("story-text").querySelector("img")).toBeNull();
  });
});
