"use server";

import { requireUser, getProfile } from "@/lib/supabase/auth";
import { localDateString } from "@/lib/date-utils";
import { evaluateTeachBack, fetchTeachableLesson } from "@/lib/self-mastery/teach-back";
import type { Grade } from "@/lib/self-mastery/teach-back-grade";
import { routeAiRequest } from "@/lib/agent-jobs/route";
import { enqueueAgentJobCore } from "@/lib/agent-jobs/core";
import { hasLiveAgentJob } from "@/lib/agent-jobs/live-job";
import { getFeedbackState, markFeedbackNotesSeen, type FeedbackState } from "@/lib/self-mastery/feedback-notes";
import { recordTeachBackUsage } from "@/lib/self-mastery/session/build-session";
import { EXPLANATION_MAX_CHARS, idInput, idListInput, textInput } from "@/lib/self-mastery/action-input";

/** The action layer for "Explain it back": the lesson picker and the evaluation. */

export interface TeachableLesson {
  id: string;
  title: string;
  coreClaim: string | null;
}

/** Lessons real enough to teach back on -- `status = 'active'`, this user's own book. */
export async function getTeachableLessons(bookId: string): Promise<TeachableLesson[]> {
  const { supabase, userId } = await requireUser();
  const book = idInput(bookId);
  if (!book) return [];
  const { data, error } = await supabase
    .from("lessons")
    .select("id, title, core_claim")
    .eq("book_id", book)
    .eq("user_id", userId)
    .eq("status", "active")
    .order("rank", { ascending: true, nullsFirst: false });
  if (error) throw error;
  return (data ?? []).map((row) => ({ id: row.id, title: row.title, coreClaim: row.core_claim }));
}

export type SubmitTeachBackResult =
  | { outcome: "evaluated"; followUpQuestions: string[]; gapFeedback: string; grade: Grade | null }
  /** No AI key but a connected agent: the explanation is saved and the agent's feedback attaches to the lesson when it arrives ("feedback later"). */
  | { outcome: "queued" }
  | { outcome: "too_short" }
  | { outcome: "no_key" }
  | { outcome: "limit" }
  | { outcome: "not_sent" }
  | { outcome: "unavailable" }
  | { outcome: "parse_failed" };

const MIN_EXPLANATION_LENGTH = 20;
export async function submitTeachBack(lessonId: string, explanation: string): Promise<SubmitTeachBackResult> {
  // Who is asking comes first, so a signed-out visitor is refused whatever they send.
  const { supabase, userId } = await requireUser();

  // The explanation is cut to EXPLANATION_MAX_CHARS (the in-app limit) before it goes anywhere; a value that is not text is empty.
  const trimmed = textInput(explanation, EXPLANATION_MAX_CHARS);
  if (trimmed.length < MIN_EXPLANATION_LENGTH) {
    return { outcome: "too_short" };
  }
  const lesson = idInput(lessonId);
  if (!lesson) return { outcome: "parse_failed" }; // no real lesson to grade against

  if ((await routeAiRequest(supabase, userId, new Date())) === "queue") {
    try {
      const found = await fetchTeachableLesson(supabase, userId, lesson);
      if (!found) return { outcome: "parse_failed" }; // no real lesson to grade against, same as the in-app path
      // Pressing Submit again after "may not have been saved" must not queue a second job for the same explanation: the queueing function does not dedupe.
      const already = await hasLiveAgentJob(supabase, userId, { kind: "self_mastery.teach_back_grade", subjectId: lesson, inputField: "explanation", inputValue: trimmed });
      if (!already) await enqueueAgentJobCore(supabase, { kind: "self_mastery.teach_back_grade", subjectId: lesson, input: { lesson: found, explanation: trimmed } });
      return { outcome: "queued" };
    } catch {
      return { outcome: "unavailable" };
    }
  }

  const result = await evaluateTeachBack(supabase, userId, lesson, trimmed);
  if (result.status !== "evaluated") {
    return { outcome: result.status };
  }

  // "recite" is only recorded on a genuine evaluated outcome (a real
  // explanation AND real gap feedback -- study-methods.ts's own
  // description) -- see recordTeachBackUsage's own header for why this
  // needs its own bridge.
  const profile = await getProfile();
  const timezone = profile?.timezone ?? "UTC";
  await recordTeachBackUsage(supabase, localDateString(new Date(), timezone));

  return { outcome: "evaluated", followUpQuestions: result.followUpQuestions, gapFeedback: result.gapFeedback, grade: result.grade };
}

/** Feedback an agent attached to earlier explanations of this lesson, and whether one is still on its way. Display-only. */
export async function getLessonFeedbackState(lessonId: string): Promise<FeedbackState> {
  const { supabase, userId } = await requireUser();
  const lesson = idInput(lessonId);
  if (!lesson) return { notes: [], pending: false };
  return getFeedbackState(supabase, userId, { subjectType: "lesson", subjectId: lesson });
}

/** The notes were shown: stop highlighting them as new. */
export async function markLessonFeedbackSeen(noteIds: string[]): Promise<void> {
  const { supabase } = await requireUser();
  await markFeedbackNotesSeen(supabase, idListInput(noteIds));
}
