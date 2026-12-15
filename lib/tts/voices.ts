// The natural (OpenAI) voices ULM uses. Pure; shared by the /api/tts route (which accepts only these) and the players.

export const TTS_VOICES = ["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse"] as const;
export type TtsVoice = (typeof TTS_VOICES)[number];

/** Stories, driving mode and the first podcast host. */
export const DEFAULT_TTS_VOICE: TtsVoice = "nova";
/** The second podcast host: a clearly different voice from the first. */
export const SECOND_TTS_VOICE: TtsVoice = "onyx";

export const isTtsVoice = (v: unknown): v is TtsVoice => typeof v === "string" && (TTS_VOICES as readonly string[]).includes(v);

/** The one-line note shown when the device's own voice reads instead. */
export const DEVICE_VOICE_NOTE = "Using your device's voice. Add an OpenAI key in Settings for a natural voice.";
export const DEVICE_VOICE_BUDGET_NOTE = "Using your device's voice: this month's AI budget is used up. You can raise it in Settings.";
