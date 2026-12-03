import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CANNOT_READ, StoryPlayer } from "../story-player";
import { StoriesView } from "../stories-view";
import { CANCEL_TO_SPEAK_GAP_MS } from "@/lib/reader/narration";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/app/(app)/library/[bookId]/story-actions", () => ({ makeLessonStory: vi.fn(), removeLessonStory: vi.fn() }));

interface Said {
  text: string;
  rate: number;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}
let said: Said[] = [];
const cancel = vi.fn();

/** A made-up browser voice: remembers what it was asked to say; the test decides when a piece ends. */
function installVoice() {
  said = [];
  vi.stubGlobal("speechSynthesis", { speak: (u: Said) => said.push(u), cancel, getVoices: () => [], addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      rate = 1;
      onend = null;
      onerror = null;
      onboundary = null;
      constructor(public text: string) {}
    },
  );
}
const stories = [
  { lessonId: "l1", bookId: "b1", bookTitle: "Book one", title: "First story", story: "Maya waits." },
  { lessonId: "l2", bookId: "b2", bookTitle: "Book two", title: "Second story", story: "Sam tries." },
  { lessonId: "l3", bookId: "b2", bookTitle: "Book two", title: "Third story", story: "Lee asks." },
];
const press = (name: string | RegExp) => act(() => void fireEvent.click(screen.getByRole("button", { name })));
const end = () => act(() => void said.at(-1)!.onend!());
const later = () => act(async () => void (await vi.advanceTimersByTimeAsync(CANCEL_TO_SPEAK_GAP_MS + 5)));
const now = () => screen.getByTestId("now-story");

beforeEach(() => {
  vi.useFakeTimers();
  cancel.mockClear();
  installVoice();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the stories player", () => {
  it("says nothing until Play, then reads title and story, and goes on into the next story by itself", () => {
    render(<StoryPlayer stories={stories} />);
    expect(said).toHaveLength(0);
    press("Play");
    expect(said.at(-1)!.text).toBe("First story.");
    end();
    expect(said.at(-1)!.text).toBe("Maya waits.");
    expect(now()).toHaveTextContent("Story 1 of 3: First story");
    end();
    expect(said.at(-1)!.text).toBe("Second story.");
    expect(now()).toHaveTextContent("Story 2 of 3: Second story");
    expect(screen.getAllByRole("listitem")[1]).toHaveAttribute("aria-current", "true");
  });
  it("after the last story it stops and says so; Play starts over", () => {
    render(<StoryPlayer stories={stories} />);
    press("Play");
    for (let i = 0; i < 6; i++) end();
    expect(said).toHaveLength(6);
    expect(screen.getByTestId("story-status")).toHaveTextContent("That was the last story.");
    expect(now()).toHaveTextContent("Story 1 of 3");
    press("Play");
    expect(said.at(-1)!.text).toBe("First story.");
  });
  it("Pause stops the voice; Play goes on from the piece it was in", () => {
    render(<StoryPlayer stories={stories} />);
    press("Play");
    end();
    cancel.mockClear();
    press("Pause");
    expect(cancel).toHaveBeenCalled();
    const count = said.length;
    press("Play");
    expect(said).toHaveLength(count + 1);
    expect(said.at(-1)!.text).toBe("Maya waits.");
  });
  it("Next and Previous while playing jump and keep reading; at the ends they are off", async () => {
    render(<StoryPlayer stories={stories} />);
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    press("Play");
    press("Next");
    await later();
    expect(said.at(-1)!.text).toBe("Second story.");
    press("Next");
    await later();
    expect(said.at(-1)!.text).toBe("Third story.");
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    press("Previous");
    await later();
    expect(said.at(-1)!.text).toBe("Second story.");
  });
  it("Next while paused only moves; Play then reads that story", async () => {
    render(<StoryPlayer stories={stories} />);
    press("Next");
    await later();
    expect(said).toHaveLength(0);
    expect(now()).toHaveTextContent("Story 2 of 3");
    press("Play");
    expect(said.at(-1)!.text).toBe("Second story.");
  });
  it("Play from here on a story", () => {
    render(<StoryPlayer stories={stories} />);
    press("Play from here: Third story");
    expect(said.at(-1)!.text).toBe("Third story.");
    expect(now()).toHaveTextContent("Story 3 of 3");
  });
  it("speed: used from the first word, and changed while reading", async () => {
    render(<StoryPlayer stories={stories} />);
    act(() => void fireEvent.change(screen.getByRole("combobox", { name: "Speed" }), { target: { value: "1.5" } }));
    expect(said).toHaveLength(0);
    press("Play");
    expect(said.at(-1)!.rate).toBe(1.5);
    act(() => void fireEvent.change(screen.getByRole("combobox", { name: "Speed" }), { target: { value: "2" } }));
    await later();
    expect(said.at(-1)!.rate).toBe(2);
    expect(said.at(-1)!.text).toBe("First story.");
  });
  it("a voice that fails is said, and the text is there", () => {
    render(<StoryPlayer stories={stories} />);
    press("Play");
    act(() => void said.at(-1)!.onerror!({ error: "synthesis-failed" }));
    expect(screen.getByTestId("story-status")).toHaveTextContent("The browser's voice stopped.");
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
  });
  it("leaving the page stops the voice", () => {
    const view = render(<StoryPlayer stories={stories} />);
    press("Play");
    cancel.mockClear();
    view.unmount();
    expect(cancel).toHaveBeenCalled();
  });
  it("the same stories drawn again keep reading; a changed list starts afresh", async () => {
    const list = (items: typeof stories) => <StoriesView list={{ available: true, stories: items, more: false }} />;
    const view = render(list(stories));
    press("Play");
    cancel.mockClear();
    view.rerender(list(stories.map((s) => ({ ...s }))));
    expect(cancel).not.toHaveBeenCalled();
    end();
    expect(said.at(-1)!.text).toBe("Maya waits.");
    view.rerender(list(stories.slice(1)));
    expect(cancel).toHaveBeenCalled();
    expect(now()).toHaveTextContent("Story 1 of 2: Second story");
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    press("Play");
    expect(said.at(-1)!.text).toBe("Second story.");
  });
  it("a browser that cannot read aloud: said plainly, no controls, every text open", () => {
    vi.unstubAllGlobals();
    render(<StoryPlayer stories={stories} />);
    expect(screen.getByTestId("cannot-read")).toHaveTextContent(CANNOT_READ);
    expect(screen.queryByTestId("story-controls")).toBeNull();
    expect(screen.queryByRole("button", { name: /Play/ })).toBeNull();
    for (const item of screen.getAllByRole("listitem")) expect(item.querySelector("details")).toHaveAttribute("open");
    expect(within(screen.getAllByRole("listitem")[0]!).getByRole("link", { name: "Book one" })).toHaveAttribute("href", "/library/b1#lesson-l1");
  });
});

describe("the Stories page's states", () => {
  it("not set up, none yet, and a cut list", () => {
    const first = render(<StoriesView list={{ available: false, stories: [], more: false }} />);
    expect(screen.getByText(/aren't set up on this server yet/)).toBeInTheDocument();
    first.unmount();
    const second = render(<StoriesView list={{ available: true, stories: [], more: false }} />);
    expect(screen.getByTestId("stories-empty")).toHaveTextContent("press Make a story");
    second.unmount();
    render(<StoriesView list={{ available: true, stories, more: true }} />);
    expect(screen.getByText("Only your newest 3 stories are shown.")).toBeInTheDocument();
    expect(screen.getByText(/Made by your AI; they can be wrong/)).toBeInTheDocument();
  });
});

describe("coming from \"Listen in Stories\" on a lesson (the address names the story)", () => {
  afterEach(() => window.history.replaceState(null, "", "/library/stories"));
  const at = (hash: string) => window.history.replaceState(null, "", `/library/stories${hash}`);

  it("that story is brought onto the screen, once, after the controls that push it down are there", () => {
    const shown: [string, boolean][] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      shown.push([this.id, screen.queryByTestId("story-controls") !== null]);
    };
    try {
      at("#story-l2");
      const { rerender, unmount } = render(<StoryPlayer stories={stories} />);
      press(/^Next/);
      rerender(<StoryPlayer stories={[...stories]} />);
      expect(shown).toEqual([["story-l2", true]]);
      unmount();
      shown.length = 0;
      at("");
      render(<StoryPlayer stories={stories} />);
      expect(shown).toEqual([]);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });
  it("nothing plays by itself; Play starts at that story", () => {
    at("#story-l2");
    render(<StoryPlayer stories={stories} />);
    expect(said).toHaveLength(0);
    expect(now()).toHaveTextContent("Story 2 of 3: Second story");
    press("Play");
    expect(said.at(-1)!.text).toBe("Second story.");
  });
  it("it is read once: after moving on, a redraw does not move the person back", async () => {
    at("#story-l2");
    const { rerender } = render(<StoryPlayer stories={stories} />);
    press(/^Next/);
    rerender(<StoryPlayer stories={[...stories]} />);
    expect(now()).toHaveTextContent("Story 3 of 3");
    press("Play");
    expect(said.at(-1)!.text).toBe("Third story.");
  });
  it.each(["", "#story-gone", "#story-l", "#l2"])("any other address (%j): the first story", (hash) => {
    at(hash);
    render(<StoryPlayer stories={stories} />);
    expect(now()).toHaveTextContent("Story 1 of 3");
    press("Play");
    expect(said.at(-1)!.text).toBe("First story.");
  });
});

describe("watch", () => {
  it("the picture shows the words being read and moves on with the next story; it can be hidden", () => {
    render(<StoryPlayer stories={stories} />);
    expect(screen.queryByTestId("watch")).not.toBeInTheDocument();
    press("Watch");
    expect(screen.getByTestId("caption")).toHaveTextContent("First story.");
    press(/^Next/);
    expect(screen.getByTestId("caption")).toHaveTextContent("Second story.");
    press("Hide the picture");
    expect(screen.queryByTestId("watch")).not.toBeInTheDocument();
  });
});
