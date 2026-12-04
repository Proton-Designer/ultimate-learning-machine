// The phone's voice, as the web's narrator wants it (lib/reader/narration.ts SpeechBackend): the same chunks, the same following along, expo-speech underneath.
import * as Speech from "expo-speech";

import type { SpeechBackend } from "@/lib/reader/narration";

export function phoneVoice(): SpeechBackend {
  return {
    speak(text, { rate, pitch }, handlers) {
      Speech.speak(text, {
        rate: Math.min(2.5, Math.max(0.5, rate)),
        ...(pitch === undefined ? {} : { pitch }),
        onDone: () => handlers.onEnd(),
        onError: (e) => handlers.onError(e?.message ?? "error"),
        // iOS and Android say which word is next; where they don't, the narrator estimates. The browser preview passes its own event, which has the same field.
        onBoundary: (e: unknown) => {
          const at = (e as { charIndex?: unknown; name?: unknown } | null) ?? {};
          if (typeof at.charIndex === "number" && (at.name === undefined || at.name === "word")) handlers.onBoundary(at.charIndex);
        },
      });
    },
    cancel() {
      void Speech.stop();
    },
  };
}
