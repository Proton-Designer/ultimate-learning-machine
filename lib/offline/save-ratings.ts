import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { computeNextState, getScheduler, toFsrsCard, toRpcNextState } from "@/lib/self-mastery/fsrs-scheduler";
import { getUserFsrsWeights } from "@/lib/self-mastery/fsrs-tuning";
import { fetchCardState, loadSessionSettings } from "@/lib/self-mastery/session/build-session";
import type { Database } from "@/lib/supabase/database.types";
import { CLOCK_SLACK_SECONDS, KEEP_DAYS, OUTCOMES, PER_SEND, type Outcome, type SentRating } from "./ratings-rules";

type TypedClient = SupabaseClient<Database>;

/**
 * Saves ratings given without internet, each as an ordinary review at the time it was practised. The next date is computed here, on the server, with the
 * same scheduler, the person's own desired retention and fitted weights; the browser sends no scheduling numbers. The database saves each id once
 * (public.submit_offline_review, database file 20261203001900).
 */
export const Sent = z.object({
  id: z.string().uuid(),
  card: z.string().uuid(),
  rating: z.number().int().min(1).max(4),
  ago: z.number().finite(),
  elapsed: z.number().finite(),
  downloadedAt: z.string().datetime({ offset: true }),
});
export const SentList = z.array(z.unknown()).max(PER_SEND);

export interface SaveResult {
  /** Final ones only; a rating that is not listed stays on the device. */
  results: { id: string; outcome: Outcome }[];
  /** Why the rest stayed: the database file is not applied yet, or something failed. Null: all were answered. */
  stopped: "not_set_up" | "failed" | null;
}

/** When it was practised by the server's clock, or why that can't be taken. */
export function practisedAt(sent: Pick<SentRating, "ago" | "downloadedAt">, now: Date): Date | "too_old" | "bad_time" {
  if (sent.ago < -CLOCK_SLACK_SECONDS) return "bad_time";
  if (sent.ago > KEEP_DAYS * 86_400) return "too_old";
  const at = new Date(now.getTime() - Math.max(0, sent.ago) * 1000);
  // never before the download it was practised in
  if (at.getTime() < Date.parse(sent.downloadedAt) - CLOCK_SLACK_SECONDS * 1000) return "bad_time";
  return at;
}

const missingColumn = (code: string | undefined) => code === "42703" || code === "PGRST204";
const missingFunction = (code: string | undefined) => code === "42883" || code === "PGRST202";
const Answer = z.enum(OUTCOMES);

export async function saveKeptRatings(client: TypedClient, userId: string, input: readonly unknown[], now: () => Date = () => new Date()): Promise<SaveResult> {
  const results: SaveResult["results"] = [];
  const list: SentRating[] = [];
  for (const raw of input) {
    const read = Sent.safeParse(raw);
    if (read.success) list.push(read.data);
    else {
      // one that can never be read must not stay for ever; without an id there is nothing to answer
      const id = z.object({ id: z.string() }).safeParse(raw);
      if (id.success) results.push({ id: id.data.id, outcome: "bad_time" });
    }
  }
  if (list.length === 0) return { results, stopped: null };
  // the oldest first: two ratings of one card go in the order they were given
  list.sort((a, b) => b.ago - a.ago);
  try {
    const ensured = await client.from("user_settings").upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });
    if (ensured.error) throw ensured.error;
    const { desiredRetention } = await loadSessionSettings(client as never, userId);
    const scheduler = getScheduler(desiredRetention, await getUserFsrsWeights(client, userId));
    for (const sent of list) {
      const outcome = await saveOne(client, userId, scheduler, sent, now());
      if (outcome === "not_set_up") return { results, stopped: "not_set_up" };
      results.push({ id: sent.id, outcome });
    }
    return { results, stopped: null };
  } catch (err) {
    console.error("saving offline ratings failed", (err as { code?: string }).code ?? (err as Error).name);
    return { results, stopped: "failed" };
  }
}

async function saveOne(client: TypedClient, userId: string, scheduler: ReturnType<typeof getScheduler>, sent: SentRating, now: Date): Promise<Outcome | "not_set_up"> {
  // asked first: saved already stays "already", whatever happened to the card or the clock since
  const saved = await client.from("reviews").select("id").eq("user_id", userId).eq("practice_id", sent.id).limit(1);
  if (saved.error) {
    if (missingColumn(saved.error.code)) return "not_set_up";
    throw saved.error;
  }
  if ((saved.data ?? []).length > 0) return "already";
  const at = practisedAt(sent, now);
  if (typeof at === "string") return at;
  for (let attempt = 0; ; attempt++) {
    const current = await fetchCardState(client as never, userId, sent.card);
    if (!current) return "gone";
    // not computed from a later review's numbers; the database holds the same rule
    if (current.lastReviewAt && Date.parse(current.lastReviewAt) >= at.getTime()) return "reviewed_since";
    const rating = sent.rating as 1 | 2 | 3 | 4;
    const { card } = computeNextState(scheduler, toFsrsCard(current, at), rating, at);
    const { data, error } = await client.rpc("submit_offline_review", {
      p_practice_id: sent.id,
      p_card_id: sent.card,
      p_rating: rating,
      p_elapsed_ms: Math.min(3_600_000, Math.max(0, Math.round(sent.elapsed))),
      p_reviewed_at: at.toISOString(),
      p_next_state: toRpcNextState(card) as unknown as never,
    });
    if (!error) return Answer.parse(data);
    if (missingFunction(error.code)) return "not_set_up";
    if (attempt === 0 && /reps must increase by exactly 1/.test(error.message)) continue;
    throw error;
  }
}
