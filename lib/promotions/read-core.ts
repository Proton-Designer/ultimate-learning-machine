import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { dateLabel, dayLabel, dueAgain } from "./check-in";
import type { DuePromotion, LessonTry, PromotionOfLesson } from "./types";

/**
 * Reads for "try a lesson", as `core(supabase, userId, timezone, ...)`. Plain selects scoped to the caller (row security is the real
 * wall; the explicit filter is the first guard). Nothing the database says is passed on as text.
 */

/** The most active promotions one person can have read at once (there is at most one per lesson). */
export const ACTIVE_PROMOTIONS_LIMIT = 5000;

/** One answer of the database never holds more rows than this: longer lists are read in pages. */
const PAGE = 1000;
/** Ids are asked for in groups: a list in a request address has to stay short. */
const IDS = 200;

type Answer = { promotion_id: string; verdict: LessonTry["answers"][number]["verdict"]; verdict_at: string; reason: string | null };

/** Every saved answer of these promotions of the caller, oldest first inside each group. */
async function readAnswers(supabase: SupabaseClient<Database>, userId: string, promotionIds: string[]): Promise<Answer[]> {
  const out: Answer[] = [];
  for (let from = 0; from < promotionIds.length; from += IDS) {
    for (let page = 0; ; page += PAGE) {
      const { data, error } = await supabase
        .from("lesson_verdicts")
        .select("promotion_id, verdict, verdict_at, reason")
        .eq("user_id", userId)
        .in("promotion_id", promotionIds.slice(from, from + IDS))
        .order("verdict_at", { ascending: true })
        .order("id", { ascending: true })
        .range(page, page + PAGE - 1);
      if (error) throw error;
      out.push(...(data ?? []));
      if ((data ?? []).length < PAGE) break;
    }
  }
  return out;
}

/** What happened the times these lessons were tried: by lesson, newest try first; tries without an answer yet are left out. */
export async function getLessonTriesCore(supabase: SupabaseClient<Database>, userId: string, timezone: string, lessonIds: string[]): Promise<Record<string, LessonTry[]>> {
  if (lessonIds.length === 0) return {};
  const wanted = new Set(lessonIds);
  // as above: all of the caller's, picked by lesson in memory
  const mine: { id: string; lesson_id: string; accepted_text: string; started_at: string }[] = [];
  for (let page = 0; ; page += PAGE) {
    const { data, error } = await supabase
      .from("lesson_promotions")
      .select("id, lesson_id, accepted_text, started_at")
      .eq("user_id", userId)
      .order("started_at", { ascending: false })
      .order("id", { ascending: true })
      .range(page, page + PAGE - 1);
    if (error) throw error;
    mine.push(...(data ?? []).filter((p) => wanted.has(p.lesson_id)));
    if ((data ?? []).length < PAGE) break;
  }
  if (mine.length === 0) return {};
  const answers = await readAnswers(supabase, userId, mine.map((p) => p.id));
  const out: Record<string, LessonTry[]> = {};
  for (const p of mine) {
    const own = answers.filter((a) => a.promotion_id === p.id);
    if (own.length === 0) continue;
    (out[p.lesson_id] ??= []).push({
      id: p.id,
      acceptedText: p.accepted_text,
      startedLabel: dateLabel(new Date(p.started_at), timezone),
      answers: own.map((a) => ({ verdict: a.verdict, dateLabel: dateLabel(new Date(a.verdict_at), timezone), whatHappened: a.reason })),
    });
  }
  return out;
}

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

  const verdicts = await readAnswers(supabase, userId, promotions.map((p) => p.id));

  const out: DuePromotion[] = [];
  for (const p of promotions) {
    const title = lessonInfo.get(p.lesson_id);
    if (title === undefined) continue; // the lesson's book is hidden (or the lesson is gone): no check-in
    const mine = verdicts.filter((v) => v.promotion_id === p.id);
    const last = mine.at(-1);
    if (last && !dueAgain(new Date(last.verdict_at), now, timezone)) continue; // "still testing" recently: not asked again yet
    out.push({
      id: p.id,
      lessonId: p.lesson_id,
      lessonTitle: title,
      acceptedText: p.accepted_text,
      startedLabel: dayLabel(new Date(p.started_at), timezone),
      timesDeferred: mine.filter((v) => v.verdict === "still_testing").length,
      answered: mine.length,
    });
  }
  return out;
}
