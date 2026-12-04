import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import { CANCEL_TO_SPEAK_GAP_MS } from "@/lib/reader/narration";
import type { Podcast } from "@/lib/self-mastery/podcast/store";
import { buildTopics } from "@/lib/self-mastery/podcast/topics";
import { BLOCKER_WORDS, NO_ANSWER, ONE_PRESS } from "../podcast-make";
import { CANNOT_READ, NO_VOICES, ONE_VOICE, REMOVE_WORDS, TWO_VOICES, TWO_VOICES_NAMED } from "../podcast-player";
import { FAILED_WORDS, PodcastFailed, PodcastView } from "../podcast-view";

const make = vi.fn();
const remove = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/podcast/actions", () => ({ makePodcastPart: (...a: unknown[]) => make(...a), removePodcastPart: (id: string) => remove(id) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

interface Said {
  text: string;
  rate: number;
  pitch?: number;
  voice?: { voiceURI: string };
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}
let said: Said[] = [];
let cancels = 0;
let voices: { voiceURI: string; name: string; lang: string; localService: boolean }[] = [];
const listeners = new Set<() => void>();
const voicesChanged = () => listeners.forEach((f) => f());
const voice = (uri: string) => ({ voiceURI: uri, name: uri, lang: "en-US", localService: true });
function installVoice(list = [voice("Ann"), voice("Ben")]) {
  said = [];
  cancels = 0;
  voices = list;
  vi.stubGlobal("speechSynthesis", { speak: (u: Said) => said.push(u), cancel: () => void cancels++, getVoices: () => voices, addEventListener: (_n: string, f: () => void) => listeners.add(f), removeEventListener: (_n: string, f: () => void) => listeners.delete(f) });
  vi.stubGlobal("SpeechSynthesisUtterance", class { rate = 1; onend = null; onerror = null; onboundary = null; constructor(public text: string) {} });
}

const lessons = Array.from({ length: 6 }, (_, i) => ({ id: `l${i + 1}`, title: `Lesson ${i + 1}`, active: true, sectionId: null }));
const part = (n: number, ids: string[]) => ({ lessonId: ids[0]!, lessonIds: ids, title: `Talk ${n}`, lines: [{ speaker: "a" as const, text: `Alpha ${n}.` }, { speaker: "b" as const, text: `Beta ${n}.` }] });
const podcast = (parts = [part(1, ["l1", "l2"]), part(2, ["l3"])], over: Partial<Podcast> = {}): Podcast => ({ bookId: "b1", bookTitle: "Pricing", available: true, topics: buildTopics(lessons, [], parts), ...over });
const view = (p = podcast()) => render(<PodcastView podcast={p} />);

const press = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const end = () => act(() => void said.at(-1)!.onend!());
const later = () => act(async () => void (await vi.advanceTimersByTimeAsync(CANCEL_TO_SPEAK_GAP_MS + 5)));
const online = (v: boolean) => {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => v });
  act(() => void window.dispatchEvent(new Event(v ? "online" : "offline")));
};

beforeEach(() => {
  make.mockReset().mockResolvedValue({ status: "made" });
  remove.mockReset().mockResolvedValue({ ok: true });
  listeners.clear();
  installVoice();
});
afterEach(() => {
  online(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the podcast page", () => {
  it("lists the parts and says, before any press, what the next one sends and how many requests the rest takes", () => {
    view();
    expect(screen.getAllByTestId("podcast-part").map((li) => li.querySelector("h2")!.textContent)).toEqual(["Talk 1", "Talk 2"]);
    expect(screen.getAllByTestId("podcast-part")[1]).toHaveTextContent("The whole book · part 2 · about 1 min");
    const box = screen.getByTestId("podcast-make");
    expect(within(box).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Lesson 4", "Lesson 5", "Lesson 6"]);
    // said once above the chapters, not inside each one
    expect(screen.getAllByText(ONE_PRESS)).toHaveLength(1);
    expect(box).not.toHaveTextContent("request with your own AI key");
    expect(box).not.toHaveTextContent("presses and");
    expect(screen.getByText(/saved lessons name no chapters/)).toHaveTextContent("usually lasts about 3 to 5 minutes.");
    expect(screen.getByText(/Made by your AI; it can be wrong/)).toBeInTheDocument();
    expect(said).toHaveLength(0);
    expect(make).not.toHaveBeenCalled();
  });
  it("what one press costs is said once above the chapters, however many there are, and not at all when nothing is left to make", () => {
    const rows = [{ id: "l1", title: "A", active: true, sectionId: "s" }, { id: "l2", title: "B", active: true, sectionId: null }];
    const open = view(podcast([], { topics: buildTopics(rows, [{ id: "s", title: "Chapter One", sortOrder: 1 }], []) }));
    expect(screen.getAllByTestId("podcast-make")).toHaveLength(2);
    expect(screen.getAllByText(ONE_PRESS)).toHaveLength(1);
    open.unmount();
    view(podcast([], { topics: buildTopics(rows.slice(0, 1), [{ id: "s", title: "Chapter One", sortOrder: 1 }], [part(1, ["l1"])]) }));
    expect(screen.queryByText(ONE_PRESS)).toBeNull();
  });
  it("several parts still to make: the true number of presses and requests", () => {
    view(podcast([]));
    expect(screen.getByTestId("podcast-make")).toHaveTextContent("The 2 parts still to make here take 2 presses and 2 requests.");
    expect(screen.getByTestId("podcast-none")).toHaveTextContent("Nothing is made until you press a button");
    expect(screen.queryByTestId("podcast-controls")).toBeNull();
  });
  it("chapters are named; a finished topic has no button", () => {
    const rows = [{ id: "l1", title: "A", active: true, sectionId: "s" }, { id: "l2", title: "B", active: true, sectionId: null }];
    view(podcast([], { topics: buildTopics(rows, [{ id: "s", title: "Chapter One", sortOrder: 1 }], [part(1, ["l1"])]) }));
    expect(screen.getByText("Parts follow the book's chapters.", { exact: false })).toBeInTheDocument();
    const [one, other] = screen.getAllByTestId("podcast-topic");
    expect(one).toHaveTextContent("Chapter One1 lesson · 1 part madeEvery lesson here is in a part.");
    expect(within(other!).getByRole("button", { name: "Make part 1: Other ideas" })).toBeInTheDocument();
  });
  it("not set up, no lessons, and a failed read each say so; a failure is not 'nothing yet'", () => {
    const { unmount } = view(podcast([], { available: false, topics: [] }));
    expect(screen.getByText("Podcasts aren't set up on this server yet.")).toBeInTheDocument();
    unmount();
    const second = view(podcast([], { topics: [] }));
    expect(screen.getByTestId("podcast-no-lessons")).toBeInTheDocument();
    second.unmount();
    render(<PodcastFailed bookId="b1" />);
    expect(screen.getByRole("alert")).toHaveTextContent(FAILED_WORDS);
    expect(screen.queryByTestId("podcast-none")).toBeNull();
    expect(screen.getByRole("link", { name: "Back to the book" })).toHaveAttribute("href", "/library/b1");
  });
});

describe("making a part", () => {
  it("one press asks once for this book and topic", async () => {
    view();
    await press("Make part 3: The whole book");
    expect(make.mock.calls).toEqual([["b1", "book", ["l4", "l5", "l6"]]]);
  });
  it("says why when nothing was made", async () => {
    make.mockResolvedValue({ status: "blocked", blocker: "no_key" });
    view();
    await press(/^Make part/);
    expect(screen.getByTestId("podcast-make-result")).toHaveTextContent(BLOCKER_WORDS.no_key);
  });
  it("a list that is no longer the next part is said, with nothing sent", async () => {
    make.mockResolvedValue({ status: "blocked", blocker: "changed" });
    view();
    await press(/^Make part/);
    expect(screen.getByTestId("podcast-make-result")).toHaveTextContent("The next part here is no longer the one listed, perhaps because another tab made a part. Nothing was sent. Reload the page.");
  });
  it("waits the long time, with the button off, and then says it cannot tell", async () => {
    vi.useFakeTimers();
    make.mockReturnValue(new Promise(() => {}));
    view();
    await press(/^Make part/);
    expect(screen.getByRole("button", { name: /^Make part/ })).toBeDisabled();
    await act(() => vi.advanceTimersByTimeAsync(SLOW_SAVE_TIMEOUT_MS - 1));
    expect(screen.queryByRole("alert")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(2));
    expect(screen.getByRole("alert")).toHaveTextContent(NO_ANSWER);
  });
  it("offline: the button is off and says why", () => {
    view();
    online(false);
    expect(screen.getByRole("button", { name: /^Make part/ })).toBeDisabled();
    expect(screen.getByText("You are offline. Making a part needs a connection.")).toBeInTheDocument();
  });
  it("a failed removal says so", async () => {
    remove.mockResolvedValue({ ok: false });
    view();
    await press("Remove this part: Talk 2");
    expect(remove.mock.calls).toEqual([["l3"]]);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't remove it");
  });
});

describe("listening", () => {
  it("two voices: each host has one, and one part follows the other by itself", async () => {
    view();
    expect(screen.getByTestId("voice-note")).toHaveTextContent(TWO_VOICES);
    // nothing is playing yet, and the line does not say it is
    expect(screen.getByTestId("now-part")).toHaveTextContent("Part 1 of 2: Talk 1");
    await press("Play");
    for (let i = 0; i < 3; i++) end();
    expect(said.map((u) => [u.text, u.voice?.voiceURI, u.pitch])).toEqual([
      ["Talk 1.", "Ann", undefined],
      ["Alpha 1.", "Ann", undefined],
      ["Beta 1.", "Ben", undefined],
      ["Talk 2.", "Ann", undefined],
    ]);
    expect(screen.getByTestId("now-part")).toHaveTextContent("Playing 2 of 2: Talk 2");
    for (let i = 0; i < 3; i++) end();
    expect(screen.getByTestId("podcast-status")).toHaveTextContent("That was the last part.");
    expect(screen.getByTestId("now-part")).not.toHaveTextContent("Playing");
  });
  it("one voice: said on the page, names spoken, one host higher and one lower", async () => {
    installVoice([voice("Ann")]);
    view();
    expect(screen.getByTestId("voice-note")).toHaveTextContent(ONE_VOICE);
    await press("Play");
    end();
    end();
    expect(said.map((u) => u.text)).toEqual(["Talk 1.", "Alex: Alpha 1.", "Sam: Beta 1."]);
    expect(said.map((u) => u.pitch)).toEqual([1.15, 1.15, 0.75]);
  });
  it("voices that arrive late are used if nothing has played; after the first Play they change nothing", async () => {
    installVoice([]);
    view();
    expect(screen.getByTestId("voice-note")).toHaveTextContent(NO_VOICES);
    voices = [voice("Ann"), voice("Ben")];
    act(() => voicesChanged());
    expect(screen.getByTestId("voice-note")).toHaveTextContent(TWO_VOICES);
    await press("Play");
    voices = [voice("Ann")];
    act(() => voicesChanged());
    expect(screen.getByTestId("voice-note")).toHaveTextContent(TWO_VOICES);
    end();
    expect(said.at(-1)!.text).toBe("Alpha 1.");
  });
  it("pause goes on from the same line; next and 'play from here' start at a part's title; speed applies", async () => {
    vi.useFakeTimers();
    view();
    await press("Play");
    end();
    await press("Pause");
    await press("Play");
    await later();
    expect(said.at(-1)!.text).toBe("Alpha 1.");
    await press("Next");
    await later();
    expect(said.at(-1)!.text).toBe("Talk 2.");
    await press("Play from here: Talk 1");
    await later();
    expect(said.at(-1)!.text).toBe("Talk 1.");
    await act(async () => void fireEvent.change(screen.getByRole("combobox"), { target: { value: "1.5" } }));
    await later();
    expect(said.at(-1)!.rate).toBe(1.5);
    await press("Pause");
    await press("Next");
    const before = said.length;
    expect(said).toHaveLength(before);
    await press("Play");
    await later();
    expect(said.at(-1)!.text).toBe("Talk 2.");
  });
  it("Play before the browser has listed any voice: it reads at once, and the two voices take over from the next line without a break", async () => {
    installVoice([]);
    view();
    expect(screen.getByTestId("voice-note")).toHaveTextContent(NO_VOICES);
    await press("Play");
    expect([said[0]!.voice, said[0]!.pitch]).toEqual([undefined, 1.15]);
    const before = cancels;
    voices = [voice("Ann"), voice("Ben")];
    act(() => voicesChanged());
    expect(screen.getByTestId("voice-note")).toHaveTextContent(TWO_VOICES_NAMED);
    expect(cancels).toBe(before);
    end();
    end();
    expect(said.slice(1).map((u) => [u.text, u.voice?.voiceURI, u.pitch])).toEqual([
      ["Alex: Alpha 1.", "Ann", undefined],
      ["Sam: Beta 1.", "Ben", undefined],
    ]);
    expect(screen.getByTestId("now-part")).toHaveTextContent("Playing 1 of 2");
    // two voices once heard are kept at the next Play, whatever the list does then
    await press("Pause");
    await press("Play");
    voices = [];
    act(() => voicesChanged());
    expect(screen.getByTestId("voice-note")).toHaveTextContent(TWO_VOICES_NAMED);
  });
  it("one voice listed at the first Play, a second a moment later: it is used from the next line on", async () => {
    installVoice([voice("Ann")]);
    view();
    await press("Play");
    voices = [voice("Ann"), voice("Ben")];
    act(() => voicesChanged());
    end();
    end();
    expect(said.at(-1)!.voice?.voiceURI).toBe("Ben");
  });
  it("the same parts drawn again leave the voice reading", async () => {
    const { rerender } = view();
    await press("Play");
    const before = cancels;
    rerender(<PodcastView podcast={podcast()} />);
    expect(cancels).toBe(before);
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    end();
    expect(said.at(-1)!.text).toBe("Alpha 1.");
  });
  it("changed parts stop the voice, the screen says nothing is playing, and Play reads the new list", async () => {
    const { rerender } = view();
    await press("Play");
    const before = cancels;
    rerender(<PodcastView podcast={podcast([part(2, ["l3"])])} />);
    expect(cancels).toBeGreaterThan(before);
    expect(screen.getByTestId("now-part")).toHaveTextContent("Part 1 of 1: Talk 2");
    await press("Play");
    expect(said.at(-1)!.text).toBe("Talk 2.");
  });
  it("after the last part, Play starts the first one again", async () => {
    view();
    await press("Play");
    for (let i = 0; i < 6; i++) end();
    expect(screen.getByTestId("podcast-status")).toHaveTextContent("That was the last part.");
    await press("Play");
    expect(said.at(-1)!.text).toBe("Talk 1.");
  });
  it("a voice that stops with an error is said, and Play goes on from the same line", async () => {
    view();
    await press("Play");
    end();
    act(() => void said.at(-1)!.onerror!({ error: "synthesis-failed" }));
    expect(screen.getByTestId("podcast-status")).toHaveTextContent("The browser's voice stopped. Press Play to try again");
    await press("Play");
    expect(said.at(-1)!.text).toBe("Alpha 1.");
    expect(screen.getByTestId("podcast-status")).toBeEmptyDOMElement();
  });
  it("Previous is off at the first part and Next at the last", async () => {
    view();
    const off = () => [screen.getByRole("button", { name: "Previous" }), screen.getByRole("button", { name: "Next" })].map((b) => (b as HTMLButtonElement).disabled);
    expect(off()).toEqual([true, false]);
    await press("Next");
    expect(off()).toEqual([false, true]);
  });
  it("Remove says before the press that making the part again is another request", () => {
    view();
    expect(screen.getByText(REMOVE_WORDS)).toBeInTheDocument();
    expect(REMOVE_WORDS).toContain("another request with your own AI key");
    for (const b of screen.getAllByRole("button", { name: /^Remove this part/ })) expect(b).toHaveAccessibleDescription(REMOVE_WORDS);
  });
  it("a browser that cannot read says so and opens every text, with the speakers named", () => {
    vi.stubGlobal("speechSynthesis", undefined);
    view();
    expect(screen.getByTestId("cannot-read")).toHaveTextContent(CANNOT_READ);
    expect(screen.queryByTestId("podcast-controls")).toBeNull();
    const texts = screen.getAllByTestId("part-text");
    expect(texts[0]!.closest("details")).toHaveAttribute("open");
    expect(texts[0]).toHaveTextContent("Alex: Alpha 1.Sam: Beta 1.");
  });
});
