import "server-only";
import { requireUser } from "@/lib/supabase/auth";
import { isEmptyAbout } from "@/lib/self-mastery/own-context/fields";
import { loadAbout } from "@/lib/self-mastery/own-context/store";
import type { LessonAnglesState } from "@/components/self-mastery/lesson-angles";
import { loadAngles } from "./store";

/** What each lesson of a book page shows under "More on this idea". Never breaks the page: a missing database file and a failed read are each said. */
export async function loadLessonAngles(lessonIds: string[]): Promise<(lessonId: string) => LessonAnglesState> {
  try {
    const { supabase, userId } = await requireUser();
    const [saved, about] = await Promise.all([loadAngles(supabase, userId, lessonIds), loadAbout(supabase, userId)]);
    if (!saved.available) return () => "not_set_up";
    const hasAbout = about.available && !isEmptyAbout(about.about);
    return (id) => ({ saved: saved.angles.get(id) ?? {}, hasAbout });
  } catch {
    return () => "failed";
  }
}
