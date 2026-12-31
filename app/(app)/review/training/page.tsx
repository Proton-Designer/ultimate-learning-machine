import { getProfile, requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { localDateString } from "@/lib/date-utils";
import { loadTrainingPage } from "@/lib/self-mastery/training/store";
import { getActivePromotionsForLessons } from "@/lib/promotions/read";
import type { PromotionOfLesson } from "@/lib/promotions/types";
import type { TrainingPage as Track } from "@/lib/self-mastery/training/shape";
import { TrainingFailed, TrainingView } from "@/components/self-mastery/training/training-view";

export const metadata = { title: "Training · ULM" };

/** The person's own training track. Without one the page only offers to add a file. A failed read is said as a failure, never as "no track". */
export default async function TrainingPage() {
  const user = await requirePageUser();
  const client = await createClient();
  let track: Track | null;
  let trying: Record<string, PromotionOfLesson> | null = null;
  try {
    const timezone = (await getProfile())?.timezone ?? "UTC";
    const now = new Date();
    track = await loadTrainingPage(client, user.id, { localDate: localDateString(now, timezone), timezone, now });
    // what is being tried is a separate part: when it can't be read, the rest of the page still works
    if (track) trying = await getActivePromotionsForLessons(track.today.map((p) => p.lessonId)).catch(() => null);
  } catch {
    return <TrainingFailed />;
  }
  return <TrainingView track={track} trying={trying} />;
}
