import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveStoredUserKey } from "./resolve-key";
import { monthWindowUtc, resolveMonthlySpendCapContext } from "./monthly-spend-cap";
import { getDefaultUsageStore, recordUsage, type UsageStore } from "./usage-log";
import { estimateTtsCostUsd, TTS_MAX_CHARS, TTS_MODEL, TTS_PROVIDER } from "./tts-pricing";
import type { TtsVoice } from "@/lib/tts/voices";

/**
 * Natural voice (OpenAI audio/speech) on the person's OWN OpenAI key. BYOK only, like embeddings: `resolveStoredUserKey` can never
 * return anyone else's key. Not routed through gatewayChat (that is chat-shaped); it reuses the same two building blocks the
 * embedding gate does: the person's own monthly ceiling (`resolveMonthlySpendCapContext`) and what they already spent this month
 * across EVERY feature (`UsageStore.monthlySpendUsdForUser`), so speech counts toward the same $ cap as everything else.
 *
 * Never throws: every outcome is a named result the route turns into plain words.
 */

export type TtsResult =
  | { status: "ok"; audio: ReadableStream<Uint8Array>; costUsd: number }
  /** No OpenAI key saved: the normal case for most people. The player uses the device's voice. */
  | { status: "no_key" }
  /** This month's budget would be passed (or could not be read: fails closed). */
  | { status: "cap"; message: string }
  | { status: "too_long" }
  /** A key existed and a real attempt failed (rejected key, provider error, network). */
  | { status: "failed"; message: string };

/** How long OpenAI gets to START answering; the audio itself streams after that. */
export const TTS_TIMEOUT_MS = 20_000;

/** A short style note for gpt-4o-mini-tts: calm, warm, clear. Ignored by models that don't take instructions. */
const STYLE = "Speak warmly and clearly, at a relaxed pace, like a friendly narrator.";

export async function synthesizeSpeech(
  supabase: SupabaseClient,
  userId: string,
  text: string,
  voice: TtsVoice,
  opts: { store?: UsageStore; at?: Date; fetchImpl?: typeof fetch } = {},
): Promise<TtsResult> {
  try {
    if (text.length > TTS_MAX_CHARS) return { status: "too_long" };
    const apiKey = await resolveStoredUserKey(supabase, userId, "openai");
    if (!apiKey) return { status: "no_key" };

    const context = await resolveMonthlySpendCapContext(supabase, userId);
    if (!context.ok) return { status: "cap", message: "Couldn't read your AI budget, so nothing was spent. Try again in a moment." };
    const store = opts.store ?? getDefaultUsageStore();
    const now = opts.at ?? new Date();
    const { startUtc, endUtc } = monthWindowUtc(now, context.timezone);
    const spentUsd = await store.monthlySpendUsdForUser(userId, startUtc, endUtc);
    const costUsd = estimateTtsCostUsd(text);
    // an unreadable usage log reads as Infinity (fail closed)
    if (!Number.isFinite(spentUsd)) return { status: "cap", message: "Couldn't read this month's AI spending, so nothing was spent. Try again in a moment." };
    if (spentUsd + costUsd > context.capUsd) {
      return {
        status: "cap",
        message: `You've reached this month's AI budget ($${spentUsd.toFixed(2)} of $${context.capUsd.toFixed(2)}). It resets at the start of next month.`,
      };
    }

    const doFetch = opts.fetchImpl ?? fetch;
    const res = await doFetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: TTS_MODEL, voice, input: text, instructions: STYLE, response_format: "mp3" }),
      signal: AbortSignal.timeout(TTS_TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 403) return { status: "failed", message: "OpenAI turned down your key. Check it in Settings." };
    if (res.status === 429) return { status: "failed", message: "OpenAI is busy or your OpenAI balance is used up. Try again later." };
    if (!res.ok || !res.body) return { status: "failed", message: "OpenAI couldn't make the voice this time." };

    // Logged once OpenAI has accepted the request: from here the audio is billed whether or not the listener hears all of it.
    await recordUsage(
      {
        userId,
        feature: "tts",
        provider: TTS_PROVIDER,
        model: TTS_MODEL,
        keySource: "user",
        promptText: text, // hashed by the store, never kept as-is
        tokens: { promptTokens: Math.ceil(text.length / 4), cachedPromptTokens: 0, completionTokens: 0, reasoningTokens: 0 },
        costUsd,
        succeeded: true,
        retryCount: 0,
      },
      store,
    );
    return { status: "ok", audio: res.body, costUsd };
  } catch {
    return { status: "failed", message: "OpenAI couldn't be reached." };
  }
}
