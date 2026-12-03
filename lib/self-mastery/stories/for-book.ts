import "server-only";
import { requireUser } from "@/lib/supabase/auth";
import type { LessonStoryState } from "@/components/self-mastery/lesson-card";
import { loadStories } from "./store";

/** What each lesson of a book page shows under "Story". Never breaks the page: without the database file nothing is offered; a failed read is said. */
export async function loadLessonStories(lessonIds: string[]): Promise<(lessonId: string) => LessonStoryState> {
  try {
    const { supabase, userId } = await requireUser();
    const saved = await loadStories(supabase, userId, lessonIds);
    if (!saved.available) return () => null;
    return (id) => ({ story: saved.stories.get(id) ?? null });
  } catch {
    return () => "failed";
  }
}
