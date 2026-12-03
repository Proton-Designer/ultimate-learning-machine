"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { savePersonSplit } from "@/lib/self-mastery/concepts/matches";
import { planMatching, runMatching, type MatchPlan, type MatchResult } from "@/lib/self-mastery/concepts/run-matching";

/**
 * The concept map's three actions. Every one reads WHO from the session first (a signed-out call throws before anything is read) and takes no person id.
 * Matching runs only from here, only on the person's own button press.
 */

export async function planConceptMatching(): Promise<MatchPlan> {
  const { supabase, userId } = await requireUser();
  return planMatching(supabase, userId);
}

export async function findMatchingIdeas(): Promise<MatchResult> {
  const { supabase, userId } = await requireUser();
  const result = await runMatching(supabase, userId);
  revalidatePath("/library/concepts");
  return result;
}

/** At most one lesson per book can be in an entry; far more than any library has books. */
const Lessons = z.array(z.string().uuid()).min(2).max(60);

/** "Not the same idea": every pair among these lessons is kept apart from now on. Only the person's own lessons can be named (the database refuses others). */
export async function splitConcept(lessonIds: string[]): Promise<{ ok: boolean }> {
  const { supabase, userId } = await requireUser();
  const parsed = Lessons.safeParse(lessonIds);
  if (!parsed.success) return { ok: false };
  const ids = [...new Set(parsed.data)];
  const pairs = ids.flatMap((x, i) => ids.slice(i + 1).map((y) => [x, y] as const));
  if (pairs.length === 0) return { ok: false };
  try {
    await savePersonSplit(supabase, userId, pairs);
  } catch {
    return { ok: false };
  }
  revalidatePath("/library/concepts");
  return { ok: true };
}
