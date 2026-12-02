import "server-only";
import { cache } from "react";
import { requireUser } from "@/lib/supabase/auth";
import { computeOverconfidenceVerdict, type ConfidenceLevel, type ConfidenceOutcomePair, type OverconfidenceVerdict } from "./overconfidence";

/** How many of the most recent confidence-tagged reviews are looked at: recent behaviour, and a bounded read. */
const RECENT_REVIEWS = 500;

/**
 * "Was it right?" for a review is the person's own rating: Good (3) or Easy (4) counts as remembered, Again (1) or Hard
 * (2) does not. Only reviews where they also tapped how sure they were are used.
 */
export function pairsFromReviews(rows: { confidence: string | null; rating: number }[]): ConfidenceOutcomePair[] {
  const known: ConfidenceLevel[] = ["sure", "think_so", "guessing"];
  return rows
    .filter((r): r is { confidence: ConfidenceLevel; rating: number } => r.confidence !== null && (known as string[]).includes(r.confidence))
    .map((r) => ({ confidence: r.confidence, correct: r.rating >= 3 }));
}

/** The signed-in person's calibration verdict from their own recent reviews. */
export const getCalibration = cache(async (): Promise<OverconfidenceVerdict> => {
  const { supabase, userId } = await requireUser();
  const { data, error } = await supabase
    .from("reviews")
    .select("confidence, rating")
    .eq("user_id", userId)
    .not("confidence", "is", null)
    .order("reviewed_at", { ascending: false })
    .limit(RECENT_REVIEWS);
  if (error) throw error;
  return computeOverconfidenceVerdict(pairsFromReviews(data ?? []));
});
