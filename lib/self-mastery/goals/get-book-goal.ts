import "server-only";
import { requireUser } from "@/lib/supabase/auth";
import { listGoals } from "./store";

/** The goal of one book and the goals of the others; null while goals aren't set up in the database. A failed read throws. */
export async function getBookGoal(bookId: string): Promise<{ goal: string | null; known: string[] } | null> {
  const { supabase, userId } = await requireUser();
  const { available, goals } = await listGoals(supabase, userId);
  if (!available) return null;
  return { goal: goals.find((g) => g.bookId === bookId)?.goal ?? null, known: [...new Set(goals.map((g) => g.goal))] };
}
