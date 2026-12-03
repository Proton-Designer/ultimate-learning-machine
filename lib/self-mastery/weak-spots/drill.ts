import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { getUserFsrsWeights } from "@/lib/self-mastery/fsrs-tuning";
import { hydrateQueueCards, loadSessionSettings, recordStudyMethods, startTodaysSession } from "@/lib/self-mastery/session/build-session";
import type { BuiltSession, QueueEntry } from "@/lib/self-mastery/session/types";
import type { StudyMethodId } from "@/lib/self-mastery/study-methods";
import { DRILL_MAX } from "./limits";
import { loadWeakSpots } from "./store";

type TypedClient = SupabaseClient<Database>;

/**
 * "Drill these" (card F10): a review of the weak spots only, one card per idea (the one missed most recently), the neediest ten. It is today's study
 * session like any other review: every answer is an ordinary review (submit_review through the same screen and queue), due or not.
 */
export async function buildDrillSession(client: TypedClient, input: { userId: string; localDate: string; timezone: string }): Promise<BuiltSession> {
  // first: it makes the settings row of a person who has none yet (see buildTodaysSession)
  const session = await startTodaysSession(client, input.localDate);
  const [settings, weights, spots] = await Promise.all([loadSessionSettings(client, input.userId), getUserFsrsWeights(client, input.userId), loadWeakSpots(client, input.userId, input.timezone)]);
  const chosen = spots.slice(0, DRILL_MAX);

  const reps = new Map<string, number>();
  if (chosen.length > 0) {
    const { data, error } = await client.from("card_states").select("card_id, reps").eq("user_id", input.userId).in("card_id", chosen.map((s) => s.missedCardId));
    if (error) throw error;
    for (const row of data ?? []) reps.set(row.card_id, row.reps);
  }
  const entries: QueueEntry[] = chosen.filter((s) => reps.has(s.missedCardId)).map((s, i) => ({ cardId: s.missedCardId, bookId: s.bookId, queuePosition: i, reason: "due" }));
  // how often each card had been answered when this drill was made: the screen saves nothing for one answered elsewhere since
  const cards = (await hydrateQueueCards(client, entries)).map((c) => ({ ...c, repsAtLoad: reps.get(c.id)! }));

  const methods: StudyMethodId[] = [];
  if (cards.length > 0) methods.push("retrieval");
  if (new Set(cards.map((c) => c.bookId)).size > 1) methods.push("interleave");
  await recordStudyMethods(client, session.id, methods);

  return { session, plan: { warmUp: [], due: cards, fresh: [], closer: null }, settings, fsrsWeights: weights ?? null, overflowDueCount: 0 };
}
