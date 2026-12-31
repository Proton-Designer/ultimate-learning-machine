import "server-only";
import { getUserFsrsWeights } from "@/lib/self-mastery/fsrs-tuning";
import { hydrateQueueCards, loadSessionSettings, recordStudyMethods, startTodaysSession } from "@/lib/self-mastery/session/build-session";
import type { BuiltSession, QueueEntry } from "@/lib/self-mastery/session/types";
import type { createClient } from "@/lib/supabase/server";
import { loadTrainingCards, type When } from "./store";

type TypedClient = Awaited<ReturnType<typeof createClient>>;

/** Today's training session. Every answer is an ordinary review (submit_review through the same screen and queue); only the choice of cards is its own. */
export async function buildTrainingSession(client: TypedClient, input: { userId: string } & When): Promise<BuiltSession> {
  // first: it makes the settings row of a person who has none yet (see buildTodaysSession)
  const session = await startTodaysSession(client, input.localDate);
  const [settings, weights, chosen] = await Promise.all([loadSessionSettings(client, input.userId), getUserFsrsWeights(client, input.userId), loadTrainingCards(client, input.userId, input)]);
  const all = [...chosen.due, ...chosen.fresh];
  const entries: QueueEntry[] = all.map((c, i) => ({ cardId: c.cardId, bookId: chosen.bookId!, queuePosition: i, reason: c.state === "new" ? "new" : "due" }));
  const reps = new Map(all.map((c) => [c.cardId, c.reps]));
  // how often each card had been answered when this session was made: the screen saves nothing for one answered elsewhere since
  const cards = (await hydrateQueueCards(client, entries)).map((c) => ({ ...c, repsAtLoad: reps.get(c.id)! }));
  if (cards.length > 0) await recordStudyMethods(client, session.id, ["retrieval"]);
  return { session, plan: { warmUp: [], due: cards.filter((c) => c.reason === "due"), fresh: cards.filter((c) => c.reason === "new"), closer: null }, settings, fsrsWeights: weights ?? null, overflowDueCount: 0 };
}
