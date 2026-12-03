import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { checkInDueAt } from "./check-in";
import { GENERIC_MESSAGE, PromotionMessage } from "./messages";
import type { Verdict } from "./types";

/**
 * The two writes of "try a lesson", written as `core(supabase, userId, ...)` so a test can run them against a fake or a real
 * database. They THROW with a message a person can act on; the server actions (app/(app)/personal/promotion-actions.ts) turn that
 * into a returned value. The database is the real guarantee for two rules (one active promotion per lesson; a retired promotion takes
 * no further verdict; a saved verdict can't be changed); the reads here only give the common case a clear message.
 *
 * Every query is filtered by the caller's own id. Messages are fixed text: nothing the database says is ever shown.
 */

const GENERIC = GENERIC_MESSAGE;
const UNIQUE_VIOLATION = "23505";
const FK_VIOLATION = "23503";
const CHECK_VIOLATION = "23514";
/** 55000: the database refuses a verdict on a promotion that already has its final answer. */
const NOT_IN_PREREQUISITE_STATE = "55000";

export const ALREADY_ANSWERED = "You already gave this one its final answer. An answer is saved once and can't be changed.";
export const NO_ACTION_MESSAGE = "Write what you're going to do, even one line.";
export const ANSWERED_ELSEWHERE = "This check-in already has an answer, maybe from another tab. Nothing new was saved. Reload to see it.";
export const NO_REASON_MESSAGE = "Say what didn't work. A few days from now that sentence is the part worth having.";

function pgCode(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return null;
}

export interface PromoteLessonInput {
  lessonId: string;
  acceptedText: string;
}

/** Starts trying one lesson. The check-in time is set HERE (CHECK_IN_DAYS days, in the person's own time zone), never left to the table's default. */
export async function promoteLessonCore(supabase: SupabaseClient<Database>, userId: string, timezone: string, input: PromoteLessonInput, now: Date = new Date()): Promise<{ promotionId: string }> {
  const acceptedText = input.acceptedText.trim();
  if (!acceptedText) throw new PromotionMessage(NO_ACTION_MESSAGE);

  // The lesson must be the caller's own, still active, and its book must not be hidden (a hidden book is gone from the person's view).
  const { data: lesson, error: lessonError } = await supabase
    .from("lessons")
    .select("id, books!inner(deleted_at)")
    .eq("id", input.lessonId)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();
  if (lessonError) throw new PromotionMessage(GENERIC);
  if (!lesson) throw new PromotionMessage("That lesson isn't there any more. Reload and try again.");
  const book = (lesson as unknown as { books: { deleted_at: string | null } | { deleted_at: string | null }[] }).books;
  const deletedAt = Array.isArray(book) ? book[0]?.deleted_at : book?.deleted_at;
  if (deletedAt) throw new PromotionMessage("That book is hidden, so its lessons can't be tried. Restore the book first.");

  const { data, error } = await supabase
    .from("lesson_promotions")
    .insert({
      user_id: userId, // the database sets it from the caller anyway; supplied because it is known, never trusted
      lesson_id: input.lessonId,
      accepted_text: acceptedText,
      verdict_due_at: checkInDueAt(now, timezone).toISOString(),
    })
    .select("id")
    .single();

  if (error) {
    switch (pgCode(error)) {
      case UNIQUE_VIOLATION:
        throw new PromotionMessage("You're already trying this lesson. Give that run its answer first.");
      case FK_VIOLATION:
        throw new PromotionMessage("That lesson isn't there any more. Reload and try again.");
      case CHECK_VIOLATION:
        throw new PromotionMessage(NO_ACTION_MESSAGE);
      default:
        throw new PromotionMessage(GENERIC);
    }
  }
  if (!data) throw new PromotionMessage("That didn't save. You may have been signed out. Reload and try again.");
  return { promotionId: data.id };
}

export interface RecordVerdictInput {
  promotionId: string;
  verdict: Verdict;
  /** What happened, in the person's words. Required when the verdict is "abandoned" (the database requires it too), optional otherwise. */
  reason: string;
  /** How many answers the promotion had on the screen the person answered from. */
  answered: number;
}

/**
 * The id of the answer number `answered` + 1 of a promotion. Worked out, not drawn: a second press, a retry or a second tab answering the same check-in
 * makes the same id, and the table's own key lets only one of them in.
 */
export function answerId(userId: string, promotionId: string, answered: number): string {
  const h = createHash("sha256").update(`ulm-verdict:${userId}:${promotionId}:${answered}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function recordVerdictCore(supabase: SupabaseClient<Database>, userId: string, input: RecordVerdictInput): Promise<{ verdictId: string }> {
  const reason = input.reason.trim();
  if (input.verdict === "abandoned" && !reason) throw new PromotionMessage(NO_REASON_MESSAGE);

  const { data: promotion, error: readError } = await supabase
    .from("lesson_promotions")
    .select("id, retired_at")
    .eq("id", input.promotionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (readError) throw new PromotionMessage(GENERIC);
  if (!promotion) throw new PromotionMessage("That one isn't there any more. Reload to see what is still open.");

  const { data: saved, error: savedError } = await supabase.from("lesson_verdicts").select("id, verdict, reason").eq("user_id", userId).eq("promotion_id", input.promotionId);
  if (savedError) throw new PromotionMessage(GENERIC);
  const id = answerId(userId, input.promotionId, input.answered);
  const same = (row: { verdict: string; reason: string | null }) => row.verdict === input.verdict && (row.reason ?? "") === reason;
  const earlier = (saved ?? []).find((v) => v.id === id);
  // this very answer is already there (it was saved, and its reply was lost): it is not saved twice, and not called a failure
  if (earlier && same(earlier)) return { verdictId: id };
  // A promotion that already has its final answer takes no more: the database's own trigger is the guarantee (it is caught below);
  // this read only gives the common case a clear message without a database error.
  if (promotion.retired_at) throw new PromotionMessage(ALREADY_ANSWERED);
  if (earlier || (saved ?? []).length !== input.answered) throw new PromotionMessage(ANSWERED_ELSEWHERE);

  const { data, error } = await supabase
    .from("lesson_verdicts")
    .insert({ id, user_id: userId, promotion_id: input.promotionId, verdict: input.verdict, reason: reason || null })
    .select("id")
    .single();

  if (error) {
    switch (pgCode(error)) {
      case UNIQUE_VIOLATION: {
        // another request for the same answer got there between the read and the write
        const { data: first } = await supabase.from("lesson_verdicts").select("verdict, reason").eq("user_id", userId).eq("id", id).maybeSingle();
        if (first && same(first)) return { verdictId: id };
        throw new PromotionMessage(ANSWERED_ELSEWHERE);
      }
      case NOT_IN_PREREQUISITE_STATE:
        throw new PromotionMessage(ALREADY_ANSWERED);
      case CHECK_VIOLATION:
        throw new PromotionMessage(NO_REASON_MESSAGE);
      case FK_VIOLATION:
        throw new PromotionMessage("That one isn't there any more. Reload to see what is still open.");
      default:
        throw new PromotionMessage(GENERIC);
    }
  }
  if (!data) throw new PromotionMessage("That didn't save. You may have been signed out. Reload and try again.");
  return { verdictId: data.id };
}
