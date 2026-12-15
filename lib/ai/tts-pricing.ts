/**
 * Text-to-speech pricing (natural voices for stories, podcasts and driving mode). Its own file, the same boundary
 * `embeddings-pricing.ts` keeps: a speech call is text in, audio out, with no prompt/completion split the chat estimate expects.
 *
 * ONE NUMBER PER CHARACTER. OpenAI bills `gpt-4o-mini-tts` by tokens ($0.60 / 1M text input tokens, $12.00 / 1M audio output
 * tokens; source: https://developers.openai.com/api/docs/pricing, fetched 2026-12-14). The audio side is what costs, and it
 * follows the length of the speech, so the text length is a fair measure: OpenAI's own estimate for this model is about $0.015 a
 * minute, and a minute of speech is about 900 characters (~15 characters a second), which is about $16.70 per 1M characters.
 * The rate below rounds that UP to $20 per 1M characters, so the monthly cap never under-counts. For comparison, `tts-1` is a
 * flat $15.00 per 1M characters on the same page.
 *
 * The speech endpoint reports no usage, so the same estimate is what gets logged after the call.
 */

export const TTS_MODEL = "gpt-4o-mini-tts";
export const TTS_PROVIDER = "openai";

/** USD per character of input text for TTS_MODEL (see the header for where the number comes from). */
export const TTS_USD_PER_CHAR = 20 / 1_000_000;

/** The longest text one request may carry. The client sends a few sentences at a time, far below this. */
export const TTS_MAX_CHARS = 4000;

export function estimateTtsCostUsd(text: string): number {
  return text.length * TTS_USD_PER_CHAR;
}
