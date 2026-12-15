import type { SpeakHandlers, SpeechBackend } from "./narration";
import { DEFAULT_TTS_VOICE, DEVICE_VOICE_BUDGET_NOTE, DEVICE_VOICE_NOTE } from "@/lib/tts/voices";

/**
 * A narration backend that reads with a natural OpenAI voice (POST /api/tts, the person's own key) and falls back to the device's
 * voice (`fallback`, normally the Web Speech backend) for good the first time that does not work: no key, budget used up, a
 * failed call, or audio the browser won't play. `onFallback` says why, once, so the page can show a one-line note.
 *
 * The narrator hands over one sentence-sized chunk at a time; `prepare` asks for the NEXT chunk while the current one plays, so
 * one chunk follows another without a wait. One audio element is reused for every chunk and "unlocked" with a silent sound inside
 * the first speak() (which runs in the Play tap), because iPhone Safari only lets audio start from a tap.
 */

export type FallbackReason = "no_key" | "cap" | "failed";

export const fallbackNote = (reason: FallbackReason | null | undefined): string | null =>
  reason == null ? null : reason === "cap" ? DEVICE_VOICE_BUDGET_NOTE : DEVICE_VOICE_NOTE;

export interface AudioLike {
  src: string;
  playbackRate: number;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  play(): Promise<void>;
  pause(): void;
}

export interface NaturalBackendOptions {
  /** The device's own voice; null where the browser has none (then a failure is an error). */
  fallback: SpeechBackend | null;
  onFallback?: (reason: FallbackReason) => void;
  fetchImpl?: typeof fetch;
  createAudio?: () => AudioLike;
  createUrl?: (blob: Blob) => string;
  revokeUrl?: (url: string) => void;
}

/** A very short silent WAV: played once inside the tap so the audio element may play later. */
const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
/** Chunks asked for ahead and not played yet; old ones are dropped. */
const MAX_AHEAD = 4;

type Fetched = { ok: true; blob: Blob } | { ok: false; reason: FallbackReason };

export function naturalVoiceAvailable(): boolean {
  return typeof window !== "undefined" && typeof Audio !== "undefined" && typeof fetch !== "undefined";
}

async function requestAudio(doFetch: typeof fetch, text: string, voice: string): Promise<Fetched> {
  try {
    const res = await doFetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice }),
    });
    const type = res.headers.get("content-type") ?? "";
    if (res.ok && type.startsWith("audio/")) return { ok: true, blob: await res.blob() };
    let code: unknown = null;
    try {
      code = ((await res.json()) as { code?: unknown }).code;
    } catch {
      // not JSON: a plain failure
    }
    return { ok: false, reason: code === "no_key" ? "no_key" : code === "cap" ? "cap" : "failed" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

export function createNaturalVoiceBackend(opts: NaturalBackendOptions): SpeechBackend {
  const doFetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const createUrl = opts.createUrl ?? ((b: Blob) => URL.createObjectURL(b));
  const revokeUrl = opts.revokeUrl ?? ((u: string) => URL.revokeObjectURL(u));
  let audio: AudioLike | null = null;
  let unlocked = false;
  let fellBack = false;
  let generation = 0;
  let liveUrl: string | null = null;
  const ahead = new Map<string, Promise<Fetched>>();

  const audioEl = (): AudioLike => (audio ??= opts.createAudio ? opts.createAudio() : (new Audio() as unknown as AudioLike));
  const keyOf = (text: string, voice: string) => `${voice}\u0000${text}`;
  const get = (text: string, voice: string): Promise<Fetched> => {
    const key = keyOf(text, voice);
    const found = ahead.get(key);
    if (found) {
      ahead.delete(key);
      return found;
    }
    return requestAudio(doFetch, text, voice);
  };
  const release = () => {
    if (liveUrl) revokeUrl(liveUrl);
    liveUrl = null;
  };

  function fallBack(reason: FallbackReason, text: string, o: Parameters<SpeechBackend["speak"]>[1], handlers: SpeakHandlers) {
    if (!fellBack) {
      fellBack = true;
      ahead.clear();
      opts.onFallback?.(reason);
    }
    if (opts.fallback) opts.fallback.speak(text, o, handlers);
    else handlers.onError("unsupported");
  }

  return {
    speak(text, o, handlers) {
      if (fellBack) {
        if (opts.fallback) opts.fallback.speak(text, o, handlers);
        else handlers.onError("unsupported");
        return;
      }
      const gen = ++generation;
      const el = audioEl();
      if (!unlocked) {
        unlocked = true;
        try {
          el.src = SILENT_WAV;
          void el.play().catch(() => {});
        } catch {
          // a later play() will say if audio can't start
        }
      }
      const voice = o.ttsVoice ?? DEFAULT_TTS_VOICE;
      void get(text, voice).then((got) => {
        if (gen !== generation) return; // cancelled meanwhile
        if (!got.ok) return fallBack(got.reason, text, o, handlers);
        release();
        const url = createUrl(got.blob);
        liveUrl = url;
        el.onended = () => {
          if (gen !== generation) return;
          release();
          handlers.onEnd();
        };
        el.onerror = () => {
          if (gen !== generation) return;
          release();
          fallBack("failed", text, o, handlers);
        };
        el.src = url;
        el.playbackRate = Math.min(2.5, Math.max(0.5, o.rate));
        el.play().catch(() => {
          if (gen !== generation) return;
          release();
          fallBack("failed", text, o, handlers);
        });
      });
    },
    prepare(text, o) {
      if (fellBack) return;
      const voice = o.ttsVoice ?? DEFAULT_TTS_VOICE;
      const key = keyOf(text, voice);
      if (ahead.has(key)) return;
      if (ahead.size >= MAX_AHEAD) ahead.delete(ahead.keys().next().value!);
      ahead.set(key, requestAudio(doFetch, text, voice));
    },
    cancel() {
      generation++;
      if (audio) {
        audio.onended = null;
        audio.onerror = null;
        try {
          audio.pause();
        } catch {
          // nothing playing
        }
      }
      release();
      opts.fallback?.cancel();
    },
  };
}
