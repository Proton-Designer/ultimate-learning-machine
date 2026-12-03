// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_LISTEN_MS, SILENCE_MS, START_MS, STOP_GRACE_MS } from "@/lib/client/speech";
import { useDictation } from "../use-dictation";
import { FakeRecognizer, heard } from "./fake-recognizer";

const phrases: string[] = [];
const take = vi.fn((p: string) => {
  phrases.push(p);
  return true;
});
const hook = (stop = false) => renderHook(({ stop }) => useDictation(take, stop), { initialProps: { stop } });
type Hook = ReturnType<typeof hook>;
const press = (h: Hook) => act(() => h.result.current.toggle());
const later = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });
const hide = (state: "hidden" | "visible") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  phrases.length = 0;
  FakeRecognizer.made = [];
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
});
afterEach(() => {
  hide("visible");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("listening", () => {
  it("is not offered without speech recognition, and a press then does nothing", () => {
    vi.unstubAllGlobals();
    const h = hook();
    expect(h.result.current.supported).toBe(false);
    press(h);
    expect(h.result.current.state).toBe("off");
  });

  it("is off until pressed: showing the button opens no microphone", () => {
    const h = hook();
    expect(h.result.current).toMatchObject({ supported: true, state: "off", problem: null });
    later(MAX_LISTEN_MS);
    expect(FakeRecognizer.made).toHaveLength(0);
  });

  it("either name of the browser's recognition works", () => {
    vi.unstubAllGlobals();
    vi.stubGlobal("SpeechRecognition", FakeRecognizer);
    const h = hook();
    press(h);
    expect(heard().log).toEqual(["start"]);
  });

  it("a press starts one listening for English, which keeps going across pauses", () => {
    const h = hook();
    press(h);
    expect(FakeRecognizer.made).toHaveLength(1);
    expect(heard()).toMatchObject({ lang: "en-US", continuous: true, interimResults: true, log: ["start"] });
    expect(h.result.current.state).toBe("listening");
  });

  it("hands over each finished phrase once, never the words still being worked out, never an empty one", () => {
    const h = hook();
    press(h);
    act(() => heard().guess("spaced"));
    expect(phrases).toEqual([]);
    act(() => {
      heard().results.pop();
      heard().hear("  spacing helps ");
    });
    act(() => heard().hear("   "));
    act(() => heard().hear("testing too"));
    act(() => heard().again());
    expect(phrases).toEqual(["spacing helps", "testing too"]);
  });

  it("a second press stops: the screen says finishing until the browser is done, and no second listening starts", () => {
    const h = hook();
    press(h);
    press(h);
    expect(heard().log).toEqual(["start", "stop"]);
    expect(h.result.current.state).toBe("finishing");
    act(() => heard().hear("last words"));
    expect(phrases).toEqual(["last words"]);
    press(h);
    expect(heard().log).toEqual(["start", "stop"]);
    act(() => heard().onend!());
    expect(h.result.current).toMatchObject({ state: "off", problem: null });
    expect(FakeRecognizer.made).toHaveLength(1);
  });

  it("a browser that never says it has stopped gets its microphone cut", () => {
    const h = hook();
    press(h);
    act(() => heard().hear("words"));
    press(h);
    later(STOP_GRACE_MS - 1);
    expect(h.result.current.state).toBe("finishing");
    later(1);
    expect(heard().log).toEqual(["start", "stop", "abort"]);
    expect(h.result.current.state).toBe("off");
  });

  it("stops after silence, counted from the last thing heard", () => {
    const h = hook();
    press(h);
    act(() => heard().onaudiostart!());
    later(SILENCE_MS - 1);
    act(() => heard().guess("still"));
    later(SILENCE_MS - 1);
    expect(heard().log).toEqual(["start"]);
    later(1);
    expect(heard().log).toEqual(["start", "stop"]);
  });

  it("the microphone opening with nobody speaking: stops after the silence time", () => {
    const h = hook();
    press(h);
    act(() => heard().onaudiostart!());
    later(SILENCE_MS);
    expect(heard().log).toEqual(["start", "stop"]);
    act(() => heard().onend!());
    expect(h.result.current.problem).toBe("nothing");
  });

  it("while the browser has not opened the microphone yet it is given longer, but not for ever", () => {
    const h = hook();
    press(h);
    later(START_MS - 1);
    expect(heard().log).toEqual(["start"]);
    later(1);
    expect(heard().log).toEqual(["start", "stop"]);
  });

  it("one press never listens longer than the longest time, however much is said", () => {
    const h = hook();
    press(h);
    // something is said every 4 s up to the very end, so silence is never what stops it
    for (let t = 0; t < MAX_LISTEN_MS; t += 4000) {
      act(() => heard().hear("more"));
      later(t + 4000 < MAX_LISTEN_MS ? 4000 : 3999);
    }
    expect(heard().log).toEqual(["start"]);
    later(1);
    expect(heard().log).toEqual(["start", "stop"]);
  });

  it("hiding the page cuts the microphone at once, and nothing that arrives after is taken", () => {
    const h = hook();
    press(h);
    hide("visible");
    expect(heard().log).toEqual(["start"]);
    hide("hidden");
    expect(heard().log).toEqual(["start", "abort"]);
    expect(h.result.current).toMatchObject({ state: "off", problem: null });
    act(() => {
      heard().hear("late");
      heard().onerror!({ error: "aborted" });
      heard().onend!();
    });
    expect(phrases).toEqual([]);
    expect(h.result.current.problem).toBeNull();
  });

  it("leaving the page, or the part of the screen going away, cuts it too", () => {
    const h = hook();
    press(h);
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(heard().log).toEqual(["start", "abort"]);
    press(h);
    h.unmount();
    expect(heard().log).toEqual(["start", "abort"]);
    heard().hear("late");
    expect(phrases).toEqual([]);
  });

  it("when told to stop it cuts the microphone, and a press then starts nothing", () => {
    const h = hook();
    press(h);
    h.rerender({ stop: true });
    expect(heard().log).toEqual(["start", "abort"]);
    expect(h.result.current.state).toBe("off");
    press(h);
    expect(FakeRecognizer.made).toHaveLength(1);
    h.rerender({ stop: false });
    expect(FakeRecognizer.made).toHaveLength(1);
    press(h);
    expect(FakeRecognizer.made).toHaveLength(2);
  });

  it("only one box listens at a time", () => {
    const first = hook();
    const second = hook();
    press(first);
    press(second);
    expect(FakeRecognizer.made.map((r) => r.log)).toEqual([["start", "abort"], ["start"]]);
    expect(first.result.current.state).toBe("off");
    expect(second.result.current.state).toBe("listening");
  });

  it("a phrase that cannot be taken ends the listening at once", () => {
    take.mockReturnValueOnce(false);
    const h = hook();
    press(h);
    act(() => {
      heard().results.push({ isFinal: true, 0: { transcript: "one" } }, { isFinal: true, 0: { transcript: "two" } });
      heard().again();
    });
    expect(take).toHaveBeenCalledTimes(1);
    expect(heard().log).toEqual(["start", "abort"]);
    expect(h.result.current.state).toBe("off");
  });

  it.each([
    ["not-allowed", "denied"],
    ["service-not-allowed", "denied"],
    ["audio-capture", "no_microphone"],
    ["network", "network"],
    ["no-speech", "nothing"],
    ["language-not-supported", "language"],
    ["something-new", "failed"],
    ["aborted", null],
  ])("the browser's '%s' is told as %s, and the next press tries again", (error, problem) => {
    const h = hook();
    press(h);
    act(() => {
      heard().onerror!({ error });
      heard().onend!();
    });
    expect(h.result.current).toMatchObject({ state: "off", problem });
    press(h);
    expect(h.result.current).toMatchObject({ state: "listening", problem: null });
    expect(FakeRecognizer.made).toHaveLength(2);
  });

  it("ending with nothing heard is said; silence after words is not 'nothing'", () => {
    const h = hook();
    press(h);
    act(() => heard().onend!());
    expect(h.result.current.problem).toBe("nothing");
    press(h);
    act(() => {
      heard().hear("words");
      heard().onerror!({ error: "no-speech" });
      heard().onend!();
    });
    expect(h.result.current.problem).toBeNull();
  });

  it("a browser that refuses to start is told, and nothing is left listening", () => {
    vi.stubGlobal(
      "webkitSpeechRecognition",
      class extends FakeRecognizer {
        start(): void {
          throw new Error("InvalidStateError");
        }
      },
    );
    const h = hook();
    press(h);
    expect(h.result.current).toMatchObject({ state: "off", problem: "failed" });
    expect(heard().log).toEqual(["abort"]);
  });
});
