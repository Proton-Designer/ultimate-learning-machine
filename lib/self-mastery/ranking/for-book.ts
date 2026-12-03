import "server-only";
import { hasUsableIngestionKey } from "@/lib/ai/gateway";
import { getProfile, requireUser } from "@/lib/supabase/auth";
import { loadBookRanking, type IdeaRank } from "./store";

/** What the book page shows about its ranking. "failed": it couldn't be read, which is never "not ranked". */
export type RankingView =
  | { status: "failed" }
  | { status: "not_set_up" }
  | { status: "ok"; rankedOn: string | null; unranked: number; lowered: number; ranked: number; ideas: number; hasKey: boolean };

export interface BookRankingForPage {
  view: RankingView;
  /** The group of each ranked idea; null when there is no saved ranking to show. */
  byLesson: Map<string, IdeaRank> | null;
}

const day = (iso: string, timezone: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: timezone }).format(new Date(iso));

/** Never breaks the book page. */
export async function loadRankingForBook(bookId: string, lessonIds: readonly string[]): Promise<BookRankingForPage> {
  try {
    const { supabase, userId } = await requireUser();
    const saved = await loadBookRanking(supabase, userId, bookId);
    if (!saved.available) return { view: { status: "not_set_up" }, byLesson: null };
    const timezone = (await getProfile())?.timezone ?? "UTC";
    // a failed key check only hides the button
    const hasKey = (await hasUsableIngestionKey(supabase, userId).catch(() => ({ usable: false }))).usable;
    const byLesson = saved.rankedAt ? saved.byLesson : null;
    return {
      view: {
        status: "ok",
        rankedOn: saved.rankedAt ? day(saved.rankedAt, timezone) : null,
        unranked: byLesson ? lessonIds.filter((id) => !byLesson.has(id)).length : 0,
        lowered: saved.lowered,
        ranked: saved.ideas,
        ideas: lessonIds.length,
        hasKey,
      },
      byLesson,
    };
  } catch {
    return { view: { status: "failed" }, byLesson: null };
  }
}
