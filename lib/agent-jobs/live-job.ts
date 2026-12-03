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
      .select("id, input")
      .eq("user_id", userId)
      .eq("kind", q.kind)
      .eq("subject_id", q.subjectId)
      .in("status", ["pending", "claimed", "applying"])
      .limit(60) // a person may have at most 50 jobs waiting (enqueue_agent_job)
      .returns<{ id: string; input: Record<string, unknown> | null }[]>();
    // The text is compared HERE, never sent as a filter: it can be thousands of characters of private writing, which does not belong in a
    // request address (too long for some servers, and addresses are kept in logs).
    return !error && (data ?? []).some((row) => row.input?.[q.inputField] === q.inputValue);
  } catch {
    return false;
  }
}
