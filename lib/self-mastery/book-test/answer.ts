import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { computeNextState, getScheduler, toFsrsCard, toRpcNextState } from "@/lib/self-mastery/fsrs-scheduler";
import { getUserFsrsWeights } from "@/lib/self-mastery/fsrs-tuning";
import { fetchCardState, loadSessionSettings } from "@/lib/self-mastery/session/build-session";
import type { Database } from "@/lib/supabase/database.types";

type TypedClient = SupabaseClient<Database>;

export interface TestAnswer {
  testId: string;
  cardId: string;
  rating: 1 | 2 | 3 | 4;
  elapsedMs: number;
  answeredText: string;
  /** What the person said before seeing the answer; null when nothing was said. */
  confidence?: "sure" | "think_so" | "guessing" | null;
}

const Saved = z.object({ status: z.enum(["recorded", "already"]), finished: z.boolean() });
export type SavedAnswer = z.infer<typeof Saved>;

/**
 * Saves one answer of a final test. It is an ordinary review: the next date is computed here, on the server, with the same scheduler, the person's own
 * desired retention and fitted weights, and the database saves the review and the test's rating together (answer_book_test), once only.
 * If the card was reviewed somewhere else between reading and saving, the database refuses the stale numbers and they are computed again, once.
 * How sure the person said they were goes with the answer (database file 20261203001600). On a database without that file the answer is saved without it,
 * so a test goes on either way.
 */
export async function saveTestAnswer(client: TypedClient, userId: string, answer: TestAnswer, now: () => Date = () => new Date()): Promise<SavedAnswer> {
  // the settings row is read below and must exist: made first (with the table's own defaults) if no other screen has made it yet, as a session start does
  const ensured = await client.from("user_settings").upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });
  if (ensured.error) throw ensured.error;
  const { desiredRetention } = await loadSessionSettings(client as never, userId);
  const scheduler = getScheduler(desiredRetention, await getUserFsrsWeights(client, userId));
  let sure = answer.confidence ?? null;
  for (let attempt = 0; ; attempt++) {
    const at = now();
    const current = await fetchCardState(client as never, userId, answer.cardId);
    const { card } = computeNextState(scheduler, toFsrsCard(current, at), answer.rating, at);
    const args = {
      p_test_id: answer.testId,
      p_card_id: answer.cardId,
      p_rating: answer.rating,
      p_elapsed_ms: answer.elapsedMs,
      p_answered_text: answer.answeredText,
      p_next_state: toRpcNextState(card) as unknown as never,
    };
    let { data, error } = await client.rpc("answer_book_test", sure === null ? args : { ...args, p_confidence: sure });
    // the database does not have the form that takes it yet
    if (sure !== null && error?.code === "PGRST202") {
      sure = null;
      ({ data, error } = await client.rpc("answer_book_test", args));
    }
    if (!error) return Saved.parse(data);
    if (attempt === 0 && /reps must increase by exactly 1/.test(error.message)) continue;
    throw error;
  }
}
