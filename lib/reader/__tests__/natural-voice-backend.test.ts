import { describe, expect, it, vi } from "vitest";
import { createNaturalVoiceBackend, fallbackNote, type AudioLike } from "../natural-voice-backend";
import type { SpeakHandlers, SpeechBackend } from "../narration";
import { DEVICE_VOICE_BUDGET_NOTE, DEVICE_VOICE_NOTE } from "@/lib/tts/voices";
import { sentenceGroups } from "@/lib/tts/sentence-groups";
import { revealCommand } from "@/lib/client/speech";

class FakeAudio implements AudioLike {
  src = "";
  playbackRate = 1;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  played: string[] = [];
  refuse = false;
  play() {
    this.played.push(this.src);
    return this.refuse && !this.src.startsWith("data:") ? Promise.reject(new Error("NotAllowedError")) : Promise.resolve();
  }
  pause() {}
}

const handlers = (): SpeakHandlers & { ended: number; errors: string[] } => {
  const h = { ended: 0, errors: [] as string[], onBoundary: () => {}, onEnd: () => void h.ended++, onError: (c: string) => void h.errors.push(c) };
  return h;
};
const flush = () => new Promise((r) => setTimeout(r, 0));
const audioResponse = () => new Response(new Blob([new Uint8Array([1])], { type: "audio/mpeg" }), { status: 200, headers: { "content-type": "audio/mpeg" } });
const jsonResponse = (code: string, status = 409) => new Response(JSON.stringify({ ok: false, code, message: "x" }), { status, headers: { "content-type": "application/json" } });

function setup(fetchImpl: (...a: unknown[]) => Promise<Response>) {
  const audio = new FakeAudio();
  const device: SpeechBackend & { said: string[] } = { said: [], speak: (t, _o, h) => (device.said.push(t), h.onEnd()), cancel: vi.fn() };
  const onFallback = vi.fn();
  const fetchMock = vi.fn(fetchImpl);
  const backend = createNaturalVoiceBackend({ fallback: device, onFallback, fetchImpl: fetchMock as unknown as typeof fetch, createAudio: () => audio, createUrl: () => "blob:1", revokeUrl: () => {} });
  return { audio, device, onFallback, fetchMock, backend };
}

describe("natural voice backend", () => {
  it("plays the audio from /api/tts with the asked voice and speed, and reports the end", async () => {
    const { audio, backend, fetchMock, device } = setup(async () => audioResponse());
    const h = handlers();
    backend.speak("Hello there.", { rate: 1.5, voiceUri: null, ttsVoice: "onyx" }, h);
    expect(audio.played[0]).toMatch(/^data:audio\/wav/); // unlocked inside the tap
    await flush();
    await flush();
    expect(JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string)).toEqual({ text: "Hello there.", voice: "onyx" });
    expect(audio.src).toBe("blob:1");
    expect(audio.playbackRate).toBe(1.5);
    audio.onended!();
    expect(h.ended).toBe(1);
    expect(device.said).toHaveLength(0);
  });

  it("prepare asks for the next chunk early and speak uses it without a second request", async () => {
    const { backend, fetchMock } = setup(async () => audioResponse());
    backend.prepare!("Next one.", { rate: 1, voiceUri: null });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    backend.speak("Next one.", { rate: 1, voiceUri: null }, handlers());
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("no key: falls back to the device voice for good, says why once, and stops asking", async () => {
    const { backend, device, onFallback, fetchMock } = setup(async () => jsonResponse("no_key"));
    const h = handlers();
    backend.speak("One.", { rate: 1, voiceUri: null }, h);
    await flush();
    await flush();
    expect(onFallback).toHaveBeenCalledWith("no_key");
    expect(device.said).toEqual(["One."]);
    expect(h.ended).toBe(1);
    backend.speak("Two.", { rate: 1, voiceUri: null }, handlers());
    expect(device.said).toEqual(["One.", "Two."]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledTimes(1);
  });

  it("budget used up, a failed call, a network error or audio the browser refuses all fall back", async () => {
    const cap = setup(async () => jsonResponse("cap", 402));
    cap.backend.speak("A.", { rate: 1, voiceUri: null }, handlers());
    await flush();
    await flush();
    expect(cap.onFallback).toHaveBeenCalledWith("cap");

    const net = setup(async () => {
      throw new Error("offline");
    });
    net.backend.speak("A.", { rate: 1, voiceUri: null }, handlers());
    await flush();
    expect(net.onFallback).toHaveBeenCalledWith("failed");
    expect(net.device.said).toEqual(["A."]);

    const refused = setup(async () => audioResponse());
    refused.audio.refuse = true;
    refused.backend.speak("A.", { rate: 1, voiceUri: null }, handlers());
    await flush();
    await flush();
    await flush();
    expect(refused.onFallback).toHaveBeenCalledWith("failed");
    expect(refused.device.said).toEqual(["A."]);
  });

  it("a cancel before the audio arrives plays nothing", async () => {
    const { backend, audio } = setup(async () => audioResponse());
    const h = handlers();
    backend.speak("A.", { rate: 1, voiceUri: null }, h);
    backend.cancel();
    await flush();
    await flush();
    expect(audio.src).not.toBe("blob:1");
    expect(h.ended).toBe(0);
  });

  it("the note names the reason in plain words", () => {
    expect(fallbackNote(null)).toBeNull();
    expect(fallbackNote(undefined)).toBeNull();
    expect(fallbackNote("no_key")).toBe(DEVICE_VOICE_NOTE);
    expect(fallbackNote("failed")).toBe(DEVICE_VOICE_NOTE);
    expect(fallbackNote("cap")).toBe(DEVICE_VOICE_BUDGET_NOTE);
  });
});

describe("sentenceGroups", () => {
  it("starts with a short piece, then bigger ones, never past the limits, keeping every word", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    const groups = sentenceGroups(text, 60, 200);
    expect(groups[0]!.length).toBeLessThanOrEqual(60);
    for (const g of groups.slice(1)) expect(g.length).toBeLessThanOrEqual(200);
    expect(groups.join(" ")).toBe(text);
  });
  it("cuts one very long sentence on spaces", () => {
    const long = `${"word ".repeat(300).trim()}.`;
    const groups = sentenceGroups(long, 100, 300);
    expect(groups.every((g) => g.length <= 300)).toBe(true);
    expect(groups.join(" ")).toBe(long);
  });
  it("empty text has no pieces", () => expect(sentenceGroups("   ")).toEqual([]));
});

describe("revealCommand", () => {
  it("finds 'show answer' and takes it out of the words", () => {
    expect(revealCommand("show answer")).toEqual({ rest: "", reveal: true });
    expect(revealCommand("it is the spacing effect. Show me the answer.")).toEqual({ rest: "it is the spacing effect.", reveal: true });
    expect(revealCommand("Reveal the answer")).toEqual({ rest: "", reveal: true });
    expect(revealCommand("the answer is spacing")).toEqual({ rest: "the answer is spacing", reveal: false });
  });
});

describe("the narrator with a backend that can prepare", () => {
  it("asks for the next chunk while the current one plays, and passes the natural voice on", async () => {
    const { createNarrator } = await import("../narration");
    const { buildDocWords } = await import("../doc-words");
    const words = buildDocWords({ blocks: [{ kind: "p", text: "First sentence here. Second one now.", firstWord: 0 }] });
    const spoken: { text: string; ttsVoice?: string }[] = [];
    const prepared: string[] = [];
    const backend: SpeechBackend = {
      speak: (text, o) => void spoken.push({ text, ttsVoice: o.ttsVoice }),
      prepare: (text) => void prepared.push(text),
      cancel: () => {},
    };
    const n = createNarrator({ backend, words, getSettings: () => ({ rate: 1, voiceUri: null, ttsVoice: "nova" }), onWord: () => {}, onFinish: () => {} });
    n.start(0);
    expect(spoken).toEqual([{ text: "First sentence here.", ttsVoice: "nova" }]);
    expect(prepared).toEqual(["Second one now."]);
    n.destroy();
  });
});
