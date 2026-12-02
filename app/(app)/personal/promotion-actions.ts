"use server";

import { revalidatePath } from "next/cache";
import { getProfile, requireUser } from "@/lib/supabase/auth";
import { idInput, textInput } from "@/lib/self-mastery/action-input";
import { promoteLessonCore, recordVerdictCore } from "@/lib/promotions/actions-core";
import { safeTimezone } from "@/lib/promotions/check-in";
import { GENERIC_MESSAGE, PromotionMessage } from "@/lib/promotions/messages";
import { isVerdict, type ActionResult } from "@/lib/promotions/types";

/**
 * The two writes of "try a lesson". The session is checked FIRST; every value from the browser is then turned into something safe
 * and bounded (text cut to a limit, ids checked, anything that is not text or a known answer refused) before it goes anywhere.
 * A failure is a returned value with a message a person can act on, never a thrown error.
 */

/** What the person writes they will do (one line to a short paragraph). */
const ACCEPTED_TEXT_MAX_CHARS = 1_000;
/** What didn't work. */
const REASON_MAX_CHARS = 1_000;

/** Only a sentence written for the person is shown; any other error (a database error, a bug) becomes the generic sentence. */
function plannedMessage(e: unknown): string {
  return e instanceof PromotionMessage ? e.message : GENERIC_MESSAGE;
}

const BAD_INPUT = "That didn't look right. Reload and try again.";

export async function promoteLesson(input: unknown): Promise<ActionResult<{ promotionId: string }>> {
  const { supabase, userId } = await requireUser();
  const raw = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const lessonId = idInput(raw.lessonId);
  if (!lessonId) return { ok: false, message: BAD_INPUT };
  const acceptedText = textInput(raw.acceptedText, ACCEPTED_TEXT_MAX_CHARS);

  let result: { promotionId: string };
  try {
    const profile = await getProfile();
    result = await promoteLessonCore(supabase, userId, safeTimezone(profile?.timezone), { lessonId, acceptedText });
  } catch (e) {
    return { ok: false, message: plannedMessage(e) };
  }
  revalidatePath("/library");
  return { ok: true, promotionId: result.promotionId };
}

export async function recordVerdict(input: unknown): Promise<ActionResult> {
  const { supabase, userId } = await requireUser();
  const raw = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const promotionId = idInput(raw.promotionId);
  if (!promotionId || !isVerdict(raw.verdict)) return { ok: false, message: BAD_INPUT };
  const reason = textInput(raw.reason, REASON_MAX_CHARS);

  try {
    await recordVerdictCore(supabase, userId, { promotionId, verdict: raw.verdict, reason });
  } catch (e) {
    return { ok: false, message: plannedMessage(e) };
  }
  revalidatePath("/library");
  return { ok: true };
}
