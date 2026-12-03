"use server";

import { requireUser } from "@/lib/supabase/auth";
import { askLibrary } from "@/lib/self-mastery/ask/ask";
import type { AskResult, Turn } from "@/lib/self-mastery/ask/rules";

/** Ask the library. WHO comes from the session first; no person id is taken. */
export async function askMyLibrary(question: string, earlier: Turn[]): Promise<AskResult> {
  const { supabase, userId } = await requireUser();
  try {
    return await askLibrary(supabase, userId, question, earlier);
  } catch {
    return { status: "failed", message: "Something went wrong. Nothing was saved." };
  }
}
