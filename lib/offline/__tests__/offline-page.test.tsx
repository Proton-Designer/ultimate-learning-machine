// The page public/sw.js shows without internet, run as the browser would run it, with a made-up voice.
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

async function offlinePage() {
  const handlers: Record<string, (e: unknown) => void> = {};
  const self = { addEventListener: (t: string, fn: (e: unknown) => void) => (handlers[t] = fn), location: { origin: "https://ulm.test" }, clients: {}, registration: {} };
  vm.runInNewContext(readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8"), { self, URL, fetch: async () => { throw new TypeError("offline"); }, caches: { match: async () => new Response("{}") }, Response });
  let answer: Promise<Response> | null = null;
  handlers.fetch!({ request: { method: "GET", mode: "navigate", url: "https://ulm.test/feed" }, respondWith: (p: Promise<Response>) => (answer = p) });
  const r = await (answer as unknown as Promise<Response>);
  return { html: await r.text(), csp: r.headers.get("content-security-policy")! };
}

type Said = { text: string; onend: () => void; onerror: () => void };
let said: Said[] = [];
const cancel = vi.fn();
const added: [string, EventListenerOrEventListenerObject][] = [];

const pack = {
  madeAt: "2026-12-03T00:00:00Z",
  cards: [{ prompt: "Ask?", answer: "Yes." }],
  stories: [{ title: "A story", story: "It began.", book: "Book" }],
  podcasts: [{ title: "A talk", book: "Book", lines: [{ who: "Alex", text: "Hello." }, { who: "Sam", text: "Hi." }] }],
  ideas: [{ title: "An idea", why: "Because", action: null, book: "Book" }],
};

async function open(kept: unknown = pack, voice = true) {
  const { html } = await offlinePage();
  document.body.innerHTML = /<body>([\s\S]*)<script>/.exec(html)![1]!;
  vi.stubGlobal("caches", { match: async () => ({ json: async () => kept }) });
  if (voice) {
    vi.stubGlobal("SpeechSynthesisUtterance", class { onend = null; onerror = null; constructor(public text: string) {} });
    vi.stubGlobal("speechSynthesis", { speak: (u: Said) => said.push(u), cancel, speaking: false });
  }
  new Function(/<script>([\s\S]*)<\/script>/.exec(html)![1]!)();
  await waitFor(() => expect(document.body.textContent).toContain("Stories ("));
}

beforeEach(() => {
  said = [];
  cancel.mockClear();
  const real = document.addEventListener.bind(document);
  vi.spyOn(document, "addEventListener").mockImplementation((kind: string, fn: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) => {
    added.push([kind, fn]);
    real(kind, fn, o);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  added.splice(0).forEach(([kind, fn]) => document.removeEventListener(kind, fn, true));
  vi.unstubAllGlobals();
  delete (navigator as { mediaSession?: unknown }).mediaSession;
  document.body.innerHTML = "";
});

const button = (name: string) => screen.getByRole("button", { name });
const status = () => screen.getByRole("status").textContent;
/** The voice ends everything it was given since `from`. */
const voiceEnds = (from: number) => act(() => said.slice(from).forEach((u) => u.onend()));
const texts = (from = 0) => said.slice(from).map((u) => u.text.trim());

describe("the offline page", () => {
  it("shows the kept podcast parts with who says what; nothing is read until asked", async () => {
    await open();
    expect(document.body.textContent).toContain("Podcast parts (1)");
    expect(document.body.textContent).toContain("Alex: Hello.");
    expect(document.body.textContent).toContain("Two invented hosts, written by your AI.");
    expect(document.body.textContent).toContain("A locked phone may stop the browser voice.");
    expect(said).toHaveLength(0);
  });
  it("its buttons are in a bar of their own at the bottom of the screen, which stays while the page scrolls", async () => {
    await open();
    const bar = document.getElementById("bar")!;
    expect(bar.parentElement).toBe(document.body);
    expect(document.body.lastElementChild).toBe(bar);
    expect([...bar.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Previous", "Start auto-advance", "Next"]);
    expect((await offlinePage()).html).toContain("#bar{position:sticky;bottom:0");
  });
  it("auto-advance reads the stories, then the podcast parts, then the ideas, and says when it reached the end", async () => {
    await open();
    fireEvent.click(button("Start auto-advance"));
    expect(texts()).toEqual(["A story.", "It began."]);
    expect(status()).toBe("1 of 3: A story. Reading.");
    act(() => said[0]!.onend());
    expect(said).toHaveLength(2); // the story isn't over
    voiceEnds(1);
    expect(texts(2)).toEqual(["A talk.", "Hello.", "Hi."]);
    voiceEnds(2);
    expect(texts(5)).toEqual(["An idea.", "Because"]);
    voiceEnds(5);
    expect(status()).toBe("1 of 3: A story. Reached the end.");
    expect(button("Start auto-advance")).toBeTruthy();
    expect(said).toHaveLength(7);
  });
  it("a touch or key outside the hands-free buttons pauses it, one on them does not; a voice that ends late moves nothing", async () => {
    await open();
    for (const kind of ["pointerDown", "touchStart", "keyDown", "wheel"] as const) {
      fireEvent.click(button("Start auto-advance"));
      fireEvent[kind](button("Pause"));
      expect(status()).toContain("Reading.");
      fireEvent[kind](document.body);
      expect(status()).toContain("Paused.");
    }
    const n = said.length;
    voiceEnds(0);
    expect(said).toHaveLength(n);
  });
  it("previous and next move; while playing they read the one moved to", async () => {
    await open();
    fireEvent.click(button("Next"));
    expect(status()).toBe("2 of 3: A talk. ");
    expect(said).toHaveLength(0);
    fireEvent.click(button("Start auto-advance"));
    fireEvent.click(button("Next"));
    expect(texts(3)).toEqual(["An idea.", "Because"]);
    fireEvent.click(button("Next"));
    expect(status()).toContain("3 of 3");
    fireEvent.click(button("Previous"));
    expect(status()).toBe("2 of 3: A talk. Reading.");
  });
  it("a voice that fails is said and stops it", async () => {
    await open();
    fireEvent.click(button("Start auto-advance"));
    act(() => said[0]!.onerror());
    expect(status()).toContain("This browser couldn't read it aloud.");
    const n = said.length;
    voiceEnds(0);
    expect(said).toHaveLength(n);
  });
  it("lock-screen buttons pause, play and move, and the page may play its own silent sound", async () => {
    const controls: Record<string, () => void> = {};
    const session = { setActionHandler: (a: string, fn: () => void) => (controls[a] = fn), playbackState: "none" };
    Object.defineProperty(navigator, "mediaSession", { configurable: true, value: session });
    const play = vi.fn(async () => {});
    const pause = vi.fn();
    vi.stubGlobal("Audio", class { loop = false; play = play; pause = pause; });
    URL.createObjectURL = vi.fn(() => "blob:silence");
    await open();
    fireEvent.click(button("Start auto-advance"));
    expect(play).toHaveBeenCalled();
    expect(session.playbackState).toBe("playing");
    act(() => controls.nexttrack!());
    expect(status()).toBe("2 of 3: A talk. Reading.");
    act(() => controls.pause!());
    expect(session.playbackState).toBe("paused");
    act(() => controls.play!());
    expect(session.playbackState).toBe("playing");
    act(() => controls.previoustrack!());
    expect(status()).toBe("1 of 3: A story. Reading.");
    expect((await offlinePage()).csp).toContain("media-src blob:");
  });
  it("a pack kept before parts were kept says there are none", async () => {
    await open({ ...pack, podcasts: undefined });
    expect(document.body.textContent).toContain("Podcast parts (0)");
    expect(document.body.textContent).toContain("No podcast parts were kept.");
  });
  it("without a browser voice: no hands-free and no read buttons; everything can be read", async () => {
    await open(pack, false);
    expect(document.body.textContent).not.toContain("Hands-free");
    expect(screen.queryByRole("button", { name: /Read aloud|auto-advance/ })).toBeNull();
    expect(document.body.textContent).toContain("It began.");
  });
});
