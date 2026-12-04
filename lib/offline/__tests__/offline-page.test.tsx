// The page public/sw.js shows without internet, run as the browser would run it, with a made-up voice.
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toSend, waitingRatings } from "../ratings";
import { KEEP_DAYS, MAX_WAITING, RATING_PREFIX } from "../ratings-rules";
import { Sent } from "../save-ratings";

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

const card = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const able = { ...pack, owner: "me", cards: [{ id: card(1), prompt: "Ask?", answer: "Yes." }, { id: card(2), prompt: "Why?", answer: "So." }] };
const details = (prompt: string) => screen.getByText(prompt).closest("details")!;
const grade = (prompt: string, name: string) => fireEvent.click(within(details(prompt)).getByRole("button", { name }));
const count = () => document.getElementById("waiting")!.textContent;

describe("the offline page: practice that is saved later", () => {
  beforeEach(() => localStorage.clear());
  it("says beforehand what happens to a rating, and offers the four after each answer", async () => {
    await open(able);
    expect(document.body.textContent).toContain("A rating you give a card here is kept on this device and saved the next time you open ULM online, signed in; it counts for the day you practised.");
    expect(document.body.textContent).toContain(`Signing out or clearing this browser's data loses the ratings not saved yet; one not saved within ${KEEP_DAYS} days is dropped.`);
    expect(within(details("Ask?")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Again", "Hard", "Good", "Easy"]);
    expect(count()).toBe("");
    expect(localStorage.length).toBe(0);
  });
  it("a press keeps one rating the app and the server can read, with an id made then and no question or answer text", async () => {
    await open(able);
    const before = Date.now();
    details("Ask?").open = true;
    fireEvent(details("Ask?"), new Event("toggle"));
    grade("Ask?", "Good");
    const [r, ...rest] = waitingRatings("me");
    expect(rest).toEqual([]);
    expect(r).toMatchObject({ v: 1, card: card(1), rating: 3, owner: "me", downloadedAt: pack.madeAt });
    expect(r!.at).toBeGreaterThanOrEqual(before);
    expect(r!.elapsed).toBeGreaterThanOrEqual(0);
    expect(localStorage.key(0)).toBe(RATING_PREFIX + r!.id);
    expect(Sent.safeParse(toSend(r!)).success).toBe(true);
    expect(localStorage.getItem(localStorage.key(0)!)).not.toMatch(/Ask|Yes/);
    expect(details("Ask?").textContent).toContain("Kept on this device as Good. Not saved yet.");
    expect(within(details("Ask?")).queryByRole("button", { name: "Good" })).toBeNull();
    expect(count()).toBe("1 rating kept on this device, not saved yet.");
    grade("Why?", "Again");
    expect(count()).toBe("2 ratings kept on this device, not saved yet.");
    const [a, b] = waitingRatings("me");
    expect(a!.id).not.toBe(b!.id);
  });
  it("every press makes a new id of its own: the same card practised again later is a second rating, not the first one sent twice", async () => {
    await open(able);
    grade("Ask?", "Good");
    const first = waitingRatings("me")[0]!.id;
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(first).not.toBe(card(1));
    // the app saved it
    localStorage.clear();
    act(() => void window.dispatchEvent(new Event("storage")));
    grade("Ask?", "Good");
    expect(waitingRatings("me")[0]!.id).not.toBe(first);
  });
  it("a card another tab has kept a rating for takes no second one; one the app saved can be practised again", async () => {
    await open(able);
    const stale = within(details("Ask?")).getByRole("button", { name: "Easy" });
    const other = { v: 1, id: card(50), card: card(1), rating: 2, at: Date.now(), elapsed: 0, owner: "me", downloadedAt: pack.madeAt };
    localStorage.setItem(RATING_PREFIX + other.id, JSON.stringify(other));
    fireEvent.click(stale);
    expect(waitingRatings("me")).toHaveLength(1);
    expect(details("Ask?").textContent).toContain("Kept on this device as Hard.");
    localStorage.clear();
    act(() => void window.dispatchEvent(new Event("storage")));
    expect(within(details("Ask?")).getByRole("button", { name: "Easy" })).toBeTruthy();
    expect(count()).toBe("");
  });
  it("another person's ratings are neither shown nor counted", async () => {
    localStorage.setItem(RATING_PREFIX + "x", JSON.stringify({ v: 1, id: "x", card: card(1), rating: 1, at: 1, elapsed: 0, owner: "them", downloadedAt: pack.madeAt }));
    await open(able);
    expect(details("Ask?").textContent).not.toContain("Kept on this device");
    expect(count()).toBe("");
  });
  it(`holds ${MAX_WAITING} at most and says so`, async () => {
    for (let i = 0; i < MAX_WAITING; i++) localStorage.setItem(RATING_PREFIX + i, JSON.stringify({ v: 1, id: String(i), card: `other-${i}`, rating: 1, at: 1, elapsed: 0, owner: "me", downloadedAt: pack.madeAt }));
    await open(able);
    grade("Ask?", "Good");
    expect(within(details("Ask?")).getByRole("alert", { hidden: true }).textContent).toBe(`This browser holds ${MAX_WAITING} ratings already. Go online to save them first.`);
    expect(waitingRatings("me")).toHaveLength(MAX_WAITING);
  });
  it("a browser that won't keep the rating says it isn't saved", async () => {
    await open(able);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    grade("Ask?", "Good");
    expect(within(details("Ask?")).getByRole("alert", { hidden: true }).textContent).toBe("This browser couldn't keep that rating, so it isn't saved.");
    expect(waitingRatings("me")).toEqual([]);
  });
  it("a browser that can keep nothing offers no ratings and says so", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    await open(able);
    expect(document.body.textContent).toContain("This browser can't keep ratings, so practice here isn't saved.");
    expect(within(details("Ask?")).queryByRole("button")).toBeNull();
  });
  it("a download from before ratings could be saved offers none and says to download again", async () => {
    await open({ ...pack, owner: "me" });
    expect(document.body.textContent).toContain("This download is from before practice could be saved: practice here isn't saved. Download again in Settings when you have internet.");
    expect(within(details("Ask?")).queryByRole("button")).toBeNull();
    expect(localStorage.length).toBe(0);
  });
});
