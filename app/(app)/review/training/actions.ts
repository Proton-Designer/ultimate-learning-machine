"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/auth";
import { importTraining } from "@/lib/self-mastery/training/store";
import type { ImportResult } from "@/lib/self-mastery/training/shape";

/** Adds a training file to the signed-in person's own track. WHO comes from the session; the file's text is checked again in store.ts. */
export async function addTrainingFile(text: unknown): Promise<ImportResult> {
  const { supabase, userId } = await requireUser();
  const result = await importTraining(supabase, userId, text);
  revalidatePath("/review");
  revalidatePath("/review/training");
  return result;
}
