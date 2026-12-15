import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthedUser } from "@/lib/supabase/auth";
import { synthesizeSpeech } from "@/lib/ai/tts";
import { resolveStoredUserKey } from "@/lib/ai/resolve-key";
import { TTS_MAX_CHARS } from "@/lib/ai/tts-pricing";
import { DEFAULT_TTS_VOICE, isTtsVoice } from "@/lib/tts/voices";

export const dynamic = "force-dynamic";

/** The JSON body: the text (at most TTS_MAX_CHARS) plus a voice name. A little room for the JSON around it. */
const MAX_BODY_CHARS = TTS_MAX_CHARS * 2 + 200;

export type TtsErrorCode = "not_signed_in" | "bad_request" | "too_long" | "no_key" | "cap" | "failed";

const refuse = (code: TtsErrorCode, message: string, status: number) => NextResponse.json({ ok: false as const, code, message }, { status });

/**
 * GET -> {ok: true, natural}: whether this person has an OpenAI key saved, so a player knows whether to try the natural voice at
 * all. Reads nothing but that; spends nothing. Any problem reads as "no" (the device's voice is the safe answer).
 */
export async function GET() {
  try {
    const user = await getAuthedUser();
    if (!user) return refuse("not_signed_in", "Not signed in.", 401);
    const key = await resolveStoredUserKey(await createClient(), user.id, "openai");
    return NextResponse.json({ ok: true as const, natural: key !== null }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: true as const, natural: false });
  }
}

/**
 * POST {text, voice} -> audio/mpeg, read in the person's own OpenAI voice. Private (the proxy lets no signed-out request in, and
 * this handler checks the session itself). Every refusal is JSON with plain words; nothing here throws to the browser.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await getAuthedUser();
    if (!user) return refuse("not_signed_in", "Not signed in.", 401);
    const origin = request.headers.get("origin");
    if (origin && origin !== request.nextUrl.origin) return refuse("bad_request", "Cross-site request refused.", 403);

    const raw = await request.text();
    if (raw.length > MAX_BODY_CHARS) return refuse("too_long", `That text is too long to read in one go (${TTS_MAX_CHARS} characters at most).`, 413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return refuse("bad_request", "That request isn't valid.", 400);
    }
    const { text, voice } = (body ?? {}) as { text?: unknown; voice?: unknown };
    if (typeof text !== "string" || text.trim() === "") return refuse("bad_request", "There is no text to read.", 400);
    if (voice !== undefined && !isTtsVoice(voice)) return refuse("bad_request", "That voice isn't available.", 400);

    const result = await synthesizeSpeech(await createClient(), user.id, text.trim(), voice ?? DEFAULT_TTS_VOICE);
    switch (result.status) {
      case "ok":
        return new Response(result.audio, { status: 200, headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, no-store" } });
      case "no_key":
        return refuse("no_key", "No OpenAI key is saved. Add one in Settings for a natural voice.", 409);
      case "cap":
        return refuse("cap", result.message, 402);
      case "too_long":
        return refuse("too_long", `That text is too long to read in one go (${TTS_MAX_CHARS} characters at most).`, 413);
      default:
        return refuse("failed", result.message, 502);
    }
  } catch {
    return refuse("failed", "The natural voice isn't working right now.", 500);
  }
}
