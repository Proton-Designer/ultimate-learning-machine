"use server";

import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { rewriteScenario, type MineResult } from "@/lib/self-mastery/scenario-mine";

/** "Set its scenario in my work". WHO comes from the session first; no person id is taken. Something is written only from here, on the person's own press. */
export async function setScenarioInMyWork(lessonId: string): Promise<MineResult> {
  const { supabase, userId } = await requireUser();
  const id = z.string().uuid().safeParse(lessonId);
  if (!id.success) return { status: "gone" };
  return rewriteScenario(supabase, userId, id.data);
}
