import type { SupabaseClient } from "@supabase/supabase-js";
import { untypedFrom } from "@/lib/self-mastery/untyped-from";

/**
 * Is a job of this kind, for this subject, with this exact text in one input field, still waiting for the person's agent (or being worked on)?
 * Used before queueing, so pressing Submit again after "may not have been saved" does not queue a second job for the same explanation
 * (the queueing function itself does not dedupe). A failed lookup says false: it must never stop a person from queueing.
 */
export async function hasLiveAgentJob(
  supabase: SupabaseClient,
  userId: string,
  q: { kind: string; subjectId: string; inputField: string; inputValue: string },
): Promise<boolean> {
  try {
    const { data, error } = await untypedFrom(supabase, "agent_jobs")
      .select("id")
      .eq("user_id", userId)
      .eq("kind", q.kind)
      .eq("subject_id", q.subjectId)
      .in("status", ["pending", "claimed", "applying"])
      .eq(`input->>${q.inputField}`, q.inputValue)
      .limit(1)
      .returns<{ id: string }[]>();
    return !error && (data ?? []).length > 0;
  } catch {
    return false;
  }
}
