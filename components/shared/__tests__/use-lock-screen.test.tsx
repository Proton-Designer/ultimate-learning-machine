import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { silence, useLockScreen, type LockScreen } from "../use-lock-screen";

type Handler = (() => void) | null;
let handlers: Record<string, Handler>;
let session: { metadata: unknown; playbackState: string; setActionHandler: (a: string, h: Handler) => void };
const play = vi.fn();
const pause = vi.fn();
const base: LockScreen = { speaking: false, title: "Idea", album: "Book", onPlay: vi.fn(), onPause: vi.fn(), onNext: vi.fn(), onPrevious: null };
const Use = (p: LockScreen) => (useLockScreen(p), null);

beforeEach(() => {
  handlers = {};
  session = { metadata: null, playbackState: "none", setActionHandler: (a, h) => void (handlers[a] = h) };
  Object.defineProperty(navigator, "mediaSession", { configurable: true, value: session });
  vi.stubGlobal("MediaMetadata", class { constructor(public of: unknown) {} });
  vi.stubGlobal("Audio", class { loop = false; play = play; pause = pause; });
  URL.createObjectURL = vi.fn(() => "blob:silence");
  URL.revokeObjectURL = vi.fn();
  play.mockReset().mockResolvedValue(undefined);
  pause.mockReset();
  for (const f of [base.onPlay, base.onPause, base.onNext]) vi.mocked(f!).mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (navigator as { mediaSession?: unknown }).mediaSession;
});

describe("useLockScreen", () => {
  it("plays no sound until the reading starts; pauses and leaves nothing behind", () => {
    const r = render(<Use {...base} />);
    expect(play).not.toHaveBeenCalled();
    r.rerender(<Use {...base} speaking />);
    expect(play).toHaveBeenCalledTimes(1);
    expect(session.playbackState).toBe("playing");
    r.rerender(<Use {...base} />);
    expect(pause).toHaveBeenCalled();
    expect(session.playbackState).toBe("paused");
    r.unmount();
    expect(session).toMatchObject({ metadata: null, playbackState: "none" });
    expect(Object.values(handlers).every((h) => h === null)).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:silence");
  });
  it("the buttons do what the page's own do; next and previous only where there is one", () => {
    const r = render(<Use {...base} speaking />);
    act(() => { handlers.play!(); handlers.pause!(); handlers.nexttrack!(); });
    expect(base.onPlay).toHaveBeenCalledTimes(1);
    expect(base.onPause).toHaveBeenCalledTimes(1);
    expect(base.onNext).toHaveBeenCalledTimes(1);
    expect(handlers.previoustrack).toBeNull();
    const later = vi.fn();
    r.rerender(<Use {...base} speaking onPlay={later} onNext={null} onPrevious={vi.fn()} />);
    handlers.play!();
    expect(later).toHaveBeenCalledTimes(1);
    expect(handlers.nexttrack).toBeNull();
    expect(handlers.previoustrack).not.toBeNull();
  });
  it("names what is read", () => {
    render(<Use {...base} />);
    expect(session.metadata).toMatchObject({ of: { title: "Idea", album: "Book", artist: "ULM" } });
  });
  it("a refused sound, an unknown button and a browser without it break nothing", async () => {
    play.mockRejectedValue(new Error("refused"));
    session.setActionHandler = () => { throw new TypeError("unknown"); };
    const r = render(<Use {...base} speaking />);
    await act(async () => {});
    r.unmount();
    delete (navigator as { mediaSession?: unknown }).mediaSession;
    render(<Use {...base} speaking />).unmount();
  });
  it("the silence is a ten-second sound file of silence", async () => {
    const bytes = await new Promise<Uint8Array>((done) => {
      const reader = new FileReader();
      reader.onload = () => done(new Uint8Array(reader.result as ArrayBuffer));
      reader.readAsArrayBuffer(silence());
    });
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("RIFF");
    expect(bytes.length).toBe(44 + 80_000);
    expect(bytes.slice(44).every((b) => b === 128)).toBe(true);
  });
});
