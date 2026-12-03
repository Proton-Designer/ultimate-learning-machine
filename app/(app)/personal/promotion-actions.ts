"use server";

import { revalidatePath } from "next/cache";
import { getProfile, requireUser } from "@/lib/supabase/auth";
import { idInput, textInput } from "@/lib/self-mastery/action-input";
import { promoteLessonCore, recordVerdictCore } from "@/lib/promotions/actions-core";
import { safeTimezone } from "@/lib/promotions/check-in";
import { BOTH_PARTS_MESSAGE, GENERIC_MESSAGE, PromotionMessage, TOO_LONG_MESSAGE } from "@/lib/promotions/messages";
import { actionOver, cueOver, planSentence } from "@/lib/promotions/plan";
import { isVerdict, type ActionResult } from "@/lib/promotions/types";

/**
 * The two writes of "try a lesson". The session is checked FIRST; every value from the browser is then turned into something safe
 * and bounded (text cut to a limit, ids checked, anything that is not text or a known answer refused) before it goes anywhere.
 * A failure is a returned value with a message a person can act on, never a thrown error.
 */

/** What happened. */
const REASON_MAX_CHARS = 1_000;
/** More answers than one promotion will ever get. */
const ANSWERED_MAX = 10_000;

/** Only a sentence written for the person is shown; any other error (a database error, a bug) becomes the generic sentence. */
function plannedMessage(e: unknown): string {
  return e instanceof PromotionMessage ? e.message : GENERIC_MESSAGE;
}

/** Every page that shows what is being tried, or a due check-in. */
function refresh(): void {
  revalidatePath("/library");
  revalidatePath("/library/[bookId]", "page");
  revalidatePath("/review");
}

const BAD_INPUT = "That didn't look right. Reload and try again.";

export async function promoteLesson(input: unknown): Promise<ActionResult<{ promotionId: string }>> {
  const { supabase, userId } = await requireUser();
  const raw = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const lessonId = idInput(raw.lessonId);
  if (!lessonId) return { ok: false, message: BAD_INPUT };
  const cue = typeof raw.cue === "string" ? raw.cue : "";
  const action = typeof raw.action === "string" ? raw.action : "";
  // measured as the screen measures, and refused rather than cut: what is saved is what was shown
  if (cueOver(cue) > 0 || actionOver(action) > 0) return { ok: false, message: TOO_LONG_MESSAGE };
  const acceptedText = planSentence(cue, action);
  if (!acceptedText) return { ok: false, message: BOTH_PARTS_MESSAGE };

  let result: { promotionId: string };
  try {
    const profile = await getProfile();
    result = await promoteLessonCore(supabase, userId, safeTimezone(profile?.timezone), { lessonId, acceptedText });
  } catch (e) {
    return { ok: false, message: plannedMessage(e) };
  }
  refresh();
  return { ok: true, promotionId: result.promotionId };
}

export async function recordVerdict(input: unknown): Promise<ActionResult> {
  const { supabase, userId } = await requireUser();
  const raw = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const promotionId = idInput(raw.promotionId);
  const answered = typeof raw.answered === "number" && Number.isInteger(raw.answered) && raw.answered >= 0 && raw.answered <= ANSWERED_MAX ? raw.answered : null;
  if (!promotionId || !isVerdict(raw.verdict) || answered === null) return { ok: false, message: BAD_INPUT };
  const reason = textInput(raw.reason, REASON_MAX_CHARS);

  try {
    await recordVerdictCore(supabase, userId, { promotionId, verdict: raw.verdict, reason, answered });
  } catch (e) {
    return { ok: false, message: plannedMessage(e) };
  }
  refresh();
  return { ok: true };
}
