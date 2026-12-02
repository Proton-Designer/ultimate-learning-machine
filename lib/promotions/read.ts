import { getProfile, requireUser } from "@/lib/supabase/auth";
import { safeTimezone } from "./check-in";
import { getActivePromotionsByBookCore, getDueCheckInsCore } from "./read-core";
import type { DuePromotion, PromotionOfLesson } from "./types";

/** The signed-in person's active promotions among these lessons (the lessons of the book on screen). */
export async function getActivePromotionsForLessons(lessonIds: string[]): Promise<Record<string, PromotionOfLesson>> {
  const { supabase, userId } = await requireUser();
  const profile = await getProfile();
  return getActivePromotionsByBookCore(supabase, userId, safeTimezone(profile?.timezone), lessonIds);
}

/** The signed-in person's check-ins that are due now. Empty when nothing is due: the screen then shows nothing at all. */
export async function getDueCheckIns(now: Date = new Date()): Promise<DuePromotion[]> {
  const { supabase, userId } = await requireUser();
  const profile = await getProfile();
  return getDueCheckInsCore(supabase, userId, safeTimezone(profile?.timezone), now);
}
