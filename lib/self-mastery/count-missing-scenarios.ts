import "server-only";
import { createClient } from "@/lib/supabase/server";
import { getAuthedUser } from "@/lib/supabase/auth";
import { findLessonsWithoutScenario } from "./scenarios";

/** How many of the signed-in person's lessons in this book could get a scenario question. */
export async function countLessonsWithoutScenario(bookId: string): Promise<number> {
  const user = await getAuthedUser();
  if (!user) return 0;
  return (await findLessonsWithoutScenario(await createClient(), user.id, bookId)).length;
}
