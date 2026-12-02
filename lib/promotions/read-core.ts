import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { dayLabel, dueAgain } from "./check-in";
import type { DuePromotion, PromotionOfLesson } from "./types";

/**
 * Reads for "try a lesson", as `core(supabase, userId, timezone, ...)`. Plain selects scoped to the caller (row security is the real
 * wall; the explicit filter is the first guard). Nothing the database says is passed on as text.
 */

/** The most active promotions one person can have read at once (there is at most one per lesson). */
export const ACTIVE_PROMOTIONS_LIMIT = 5000;

/** The active promotions of a book's lessons, by lesson id (for the book page: "you're trying this" instead of the button). */
export async function getActivePromotionsByBookCore(supabase: SupabaseClient<Database>, userId: string, timezone: string, lessonIds: string[]): Promise<Record<string, PromotionOfLesson>> {
  if (lessonIds.length === 0) return {};
  // The caller's active promotions (at most one per lesson), picked by lesson IN MEMORY: putting every lesson id of a long book into the
  // address of the request could make it too long to be accepted, and the book page would break.
  const { data, error } = await supabase
    .from("lesson_promotions")
    .select("id, lesson_id, accepted_text, verdict_due_at")
    .eq("user_id", userId)
    .is("retired_at", null)
    .limit(ACTIVE_PROMOTIONS_LIMIT);
  if (error) throw error;
  const wanted = new Set(lessonIds);
  const out: Record<string, PromotionOfLesson> = {};
  for (const p of data ?? []) {
    if (!wanted.has(p.lesson_id)) continue;
    out[p.lesson_id] = { id: p.id, acceptedText: p.accepted_text, dueLabel: dayLabel(new Date(p.verdict_due_at), timezone) };
  }
  return out;
}

/**
 * The check-ins that are due: active promotions whose due time has passed, oldest first, for lessons of books that are NOT hidden
 * (a hidden book's lessons never ask for a check-in). A promotion the person answered "still testing" waits CHECK_IN_DAYS local days
 * after that answer before it comes back (it stays active, it is only not asked again at once).
 */
export async function getDueCheckInsCore(supabase: SupabaseClient<Database>, userId: string, timezone: string, now: Date = new Date()): Promise<DuePromotion[]> {
  const { data: promotions, error } = await supabase
    .from("lesson_promotions")
    .select("id, lesson_id, accepted_text, started_at, verdict_due_at")
    .eq("user_id", userId)
    .is("retired_at", null)
    .lte("verdict_due_at", now.toISOString())
    .order("verdict_due_at", { ascending: true })
    .limit(200);
  if (error) throw error;
  if (!promotions || promotions.length === 0) return [];

  const lessonIds = [...new Set(promotions.map((p) => p.lesson_id))];
  const { data: lessons, error: lessonsError } = await supabase.from("lessons").select("id, title, book_id").eq("user_id", userId).in("id", lessonIds);
  if (lessonsError) throw lessonsError;
  const bookIds = [...new Set((lessons ?? []).map((l) => l.book_id))];
  const { data: visibleBooks, error: booksError } =
    bookIds.length === 0 ? { data: [], error: null } : await supabase.from("books").select("id").eq("user_id", userId).is("deleted_at", null).in("id", bookIds);
  if (booksError) throw booksError;
  const visible = new Set((visibleBooks ?? []).map((b) => b.id));
  const lessonInfo = new Map((lessons ?? []).filter((l) => visible.has(l.book_id)).map((l) => [l.id, l.title]));

  const { data: verdicts, error: verdictsError } = await supabase
    .from("lesson_verdicts")
    .select("promotion_id, verdict, verdict_at")
    .eq("user_id", userId)
    .in("promotion_id", promotions.map((p) => p.id))
    .order("verdict_at", { ascending: false });
  if (verdictsError) throw verdictsError;

  const out: DuePromotion[] = [];
  for (const p of promotions) {
    const title = lessonInfo.get(p.lesson_id);
    if (title === undefined) continue; // the lesson's book is hidden (or the lesson is gone): no check-in
    const mine = (verdicts ?? []).filter((v) => v.promotion_id === p.id);
    const last = mine[0];
    if (last && !dueAgain(new Date(last.verdict_at), now, timezone)) continue; // "still testing" recently: not asked again yet
    out.push({
      id: p.id,
      lessonId: p.lesson_id,
      lessonTitle: title,
      acceptedText: p.accepted_text,
      startedLabel: dayLabel(new Date(p.started_at), timezone),
      timesDeferred: mine.filter((v) => v.verdict === "still_testing").length,
    });
  }
  return out;
}
