// The feed, built and answered as on the web: the same cards in the same order, and an answer counts like any other review.
import "@/shims/segmenter"; // first: the web feed makes a segmenter as it loads
import { feedChoices, startFeedSession } from "@/app/(app)/feed/actions";
import { gradeCard, revealCardAnswer } from "@/app/(app)/personal/self-mastery-session-actions";
import { buildFeed, type FeedItem } from "@/lib/self-mastery/feed/build-feed";
import { saveSeen } from "@/lib/self-mastery/feed/seen-store";
import { loadAllNeeds } from "@/lib/self-mastery/foundations/store";
import { loadAllRankings, NO_RANKINGS } from "@/lib/self-mastery/ranking/store";
import { requireUser } from "@/lib/supabase/auth";

export { feedChoices, gradeCard, revealCardAnswer, startFeedSession };
export type { FeedItem };

export interface Feed {
  items: FeedItem[];
  /** The AI's order or the "builds on" links couldn't be read: the feed still stands, and says so. */
  rankingsFailed: boolean;
  foundationsFailed: boolean;
}

export async function loadFeed(): Promise<Feed> {
  const { supabase, userId } = await requireUser();
  const rankings = await loadAllRankings(supabase, userId).catch(() => null);
  const needs = await loadAllNeeds(supabase, userId).catch(() => null);
  const items = await buildFeed(supabase, userId, rankings ?? NO_RANKINGS, needs ?? new Map());
  return { items, rankingsFailed: rankings === null, foundationsFailed: needs === null };
}

/** An idea the person has moved on from, noted quietly: a failure is not shown and changes nothing on screen. */
export async function noteSeen(lessonId: string): Promise<void> {
  try {
    const { supabase } = await requireUser();
    await saveSeen(supabase, { lessons: [lessonId] });
  } catch {
    // only the order of later feeds depends on it
  }
}
