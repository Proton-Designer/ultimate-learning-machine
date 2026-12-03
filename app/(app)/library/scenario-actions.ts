"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/auth";
import { idInput } from "@/lib/self-mastery/action-input";
import { writeScenarios, type ScenarioRun } from "@/lib/self-mastery/scenarios";

/** Writes scenario questions for lessons of one book that have none (at most a few per press). Only the signed-in person's own book. */
export async function writeScenarioQuestions(bookId: string): Promise<ScenarioRun | { status: "error" }> {
  // who is asking comes first: a signed-out visitor is refused whatever they send
  const { supabase, userId } = await requireUser();
  const id = idInput(bookId);
  if (!id) return { status: "error" };
  try {
    const run = await writeScenarios(supabase, userId, id);
    if (run.status === "ran" && run.written > 0) revalidatePath(`/library/${id}`);
    return run;
  } catch (err) {
    console.error("writeScenarioQuestions failed", (err as { code?: string }).code ?? (err as Error).name);
    return { status: "error" };
  }
}
