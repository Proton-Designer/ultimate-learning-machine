"use server";

import { requireUser } from "@/lib/supabase/auth";
import { practiceFeedbackFor, practiceTurnFor } from "@/lib/self-mastery/practice/practice";
import type { FeedbackResult, Line, TurnResult } from "@/lib/self-mastery/practice/rules";

/** Role-play practice (card F21). WHO comes from the session first; no person id is taken. Nothing is stored. */
export async function practiceTurn(lessonId: string, situation: string, lines: Line[]): Promise<TurnResult> {
  const { supabase, userId } = await requireUser();
  try {
    return await practiceTurnFor(supabase, userId, lessonId, situation, lines);
  } catch {
    return { status: "failed", message: "Something went wrong. Nothing was saved." };
  }
}

export async function practiceFeedback(lessonId: string, situation: string, lines: Line[]): Promise<FeedbackResult> {
  const { supabase, userId } = await requireUser();
  try {
    return await practiceFeedbackFor(supabase, userId, lessonId, situation, lines);
  } catch {
    return { status: "failed", message: "Something went wrong. Nothing was saved." };
  }
}
