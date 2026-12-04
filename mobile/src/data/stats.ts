// The Review screen's secondary cards and the weak spots, read as the web reads them. A part that can't be read is "failed", never shown as empty.
import { getDueCheckIns } from "@/lib/promotions/read";
import { getCalibration } from "@/lib/self-mastery/get-calibration";
import { getSureMisses } from "@/lib/self-mastery/get-sure-misses";
import { getStreak } from "@/lib/self-mastery/streak/get-streak";
import { loadWeakSpots, type WeakSpot } from "@/lib/self-mastery/weak-spots/store";
import { getGoalPoints, getXp } from "@/lib/self-mastery/xp/get-xp";
import { getProfile, requireUser } from "@/lib/supabase/auth";
import { getDueSummary, type DueSummary } from "./review";

export type { WeakSpot };

const orFailed = <T>(p: Promise<T>): Promise<T | "failed"> => p.catch(() => "failed" as const);

export interface ReviewHome {
  due: DueSummary;
  /** null while the account has no book to review. */
  more: null | {
    streak: Awaited<ReturnType<typeof getStreak>> | "failed";
    xp: Awaited<ReturnType<typeof getXp>> | "failed";
    goals: Awaited<ReturnType<typeof getGoalPoints>> | "failed";
    calibration: Awaited<ReturnType<typeof getCalibration>> | "failed";
    sure: Awaited<ReturnType<typeof getSureMisses>> | "failed";
    checkIns: Awaited<ReturnType<typeof getDueCheckIns>> | "failed";
  };
}

/** Everything the Review screen shows. Throws when the counts themselves can't be read. */
export async function loadReviewHome(): Promise<ReviewHome> {
  const due = await getDueSummary();
  if (!due) throw new Error("Not authenticated");
  if (!due.hasBooks) return { due, more: null };
  const [streak, xp, goals, calibration, sure, checkIns] = await Promise.all([
    orFailed(getStreak()),
    orFailed(getXp()),
    orFailed(getGoalPoints()),
    orFailed(getCalibration()),
    orFailed(getSureMisses()),
    orFailed(getDueCheckIns()),
  ]);
  return { due, more: { streak, xp, goals, calibration, sure, checkIns } };
}

export async function loadMyWeakSpots(): Promise<WeakSpot[]> {
  const { supabase, userId } = await requireUser();
  const profile = await getProfile();
  return loadWeakSpots(supabase, userId, profile?.timezone ?? "UTC");
}
