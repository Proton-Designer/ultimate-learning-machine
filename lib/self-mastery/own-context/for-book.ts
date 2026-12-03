import "server-only";
import { requireUser } from "@/lib/supabase/auth";
import type { OwnExampleState } from "@/components/self-mastery/lesson-card";
import { isEmptyAbout } from "./fields";
import { loadAbout, loadExamples } from "./store";

/**
 * What each lesson of a book page shows under "From your world", for the signed-in person. Never breaks the page: if the database file is not applied
 * nothing is offered; if the reading fails the lessons say so and read as before.
 */
export async function loadOwnExamples(lessonIds: string[]): Promise<(lessonId: string) => OwnExampleState> {
  try {
    const { supabase, userId } = await requireUser();
    const [about, saved] = await Promise.all([loadAbout(supabase, userId), loadExamples(supabase, userId, lessonIds)]);
    if (!about.available || !saved.available) return () => null;
    const hasProfile = !isEmptyAbout(about.about);
    return (id) => ({ example: saved.examples.get(id) ?? null, hasProfile });
  } catch {
    return () => "failed";
  }
}
