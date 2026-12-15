import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { localDateString } from "@/lib/date-utils";
import { loadXpRows } from "@/lib/self-mastery/xp/get-xp";
import { xpOf } from "@/lib/self-mastery/xp/rule";
import { periodPoints } from "./periods";

type TypedClient = SupabaseClient<Database>;

/** What the person's own app sends to the groups where they turned it on. Worked out from their own rows only. */
export interface Activity {
  total: number;
  week: number;
  month: number;
  /** null when they haven't opened a book in the reader. */
  readingTitle: string | null;
  readingPct: number | null;
  wordsToday: number;
}
export const READING_TITLE_MAX = 200;

/** Points (when `points`) and reading (when `reading`); a part not asked for is never read. A failed read throws. */
export async function loadMyActivity(client: TypedClient, userId: string, timezone: string, want: { points: boolean; reading: boolean }, now: Date = new Date()): Promise<Activity> {
  const out: Activity = { total: 0, week: 0, month: 0, readingTitle: null, readingPct: null, wordsToday: 0 };
  await Promise.all([
    want.points &&
      loadXpRows(client, userId).then((rows) => {
        out.total = xpOf(rows, timezone, now).total;
        ({ week: out.week, month: out.month } = periodPoints(rows, timezone, now));
      }),
    want.reading && readingOf(client, userId, timezone, now).then((r) => Object.assign(out, r)),
  ]);
  return out;
}

async function readingOf(client: TypedClient, userId: string, timezone: string, now: Date): Promise<Pick<Activity, "readingTitle" | "readingPct" | "wordsToday">> {
  const [positions, sessions] = await Promise.all([
    client.from("reader_positions").select("book_id, word_index").eq("user_id", userId).order("updated_at", { ascending: false }).limit(10),
    client.from("reader_sessions").select("words_read").eq("user_id", userId).eq("local_date", localDateString(now, timezone)).limit(5000),
  ]);
  if (positions.error) throw positions.error;
  if (sessions.error) throw sessions.error;
  const wordsToday = (sessions.data ?? []).reduce((s, r) => s + Math.max(0, r.words_read), 0);
  const ids = (positions.data ?? []).map((p) => p.book_id);
  if (ids.length === 0) return { readingTitle: null, readingPct: null, wordsToday };
  const books = await client.from("books").select("id, title, reader_word_count").eq("user_id", userId).in("id", ids).is("deleted_at", null);
  if (books.error) throw books.error;
  const bookOf = new Map((books.data ?? []).map((b) => [b.id, b]));
  // the book read most recently that is still in the library (a binned book is never named)
  const latest = (positions.data ?? []).find((p) => bookOf.has(p.book_id));
  if (!latest) return { readingTitle: null, readingPct: null, wordsToday };
  const book = bookOf.get(latest.book_id)!;
  const pct = book.reader_word_count && book.reader_word_count > 0 ? Math.min(100, Math.max(0, Math.round((latest.word_index / book.reader_word_count) * 100))) : null;
  return { readingTitle: book.title.slice(0, READING_TITLE_MAX), readingPct: pct, wordsToday };
}

/** The database function's arguments: what isn't shown is sent as nothing. */
export function activityArgs(a: Activity, want: { points: boolean; reading: boolean }) {
  return {
    p_points: want.points ? a.total : null,
    p_points_week: want.points ? a.week : null,
    p_points_month: want.points ? a.month : null,
    p_reading_title: want.reading ? a.readingTitle : null,
    p_reading_pct: want.reading ? a.readingPct : null,
    p_words_today: want.reading ? a.wordsToday : null,
  };
}
