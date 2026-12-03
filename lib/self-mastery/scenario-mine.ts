import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { gatewayChat } from "@/lib/ai/gateway";
import { NOT_SENT, notSent } from "@/lib/ai/not-sent";
import { isEmptyAbout } from "@/lib/self-mastery/own-context/fields";
import { loadAbout } from "@/lib/self-mastery/own-context/store";
import { readScenarioReply, scenarioSystemPrompt, scenarioUserPrompt } from "@/lib/self-mastery/scenarios";
import type { Database } from "@/lib/supabase/database.types";

type TypedClient = SupabaseClient<Database>;

/**
 * "Set its scenario in my work": rewrites ONE idea's scenario question, written while the book was processed, with what the person wrote under About you.
 * One request with their own AI for one press, with the same rules and checks as a scenario written by press (scenarios.ts). Only a question that was never
 * answered: one the person has begun keeps its words.
 */
export const FEATURE = "scenario_questions";
export const TIMEOUT_MS = 30_000;

export type MineResult = { status: "rewritten" | "no_profile" | "gone" | "answered" | "paused" | "no_key" } | { status: "limit" | "failed"; message: string };

const COULD_NOT_LOOK = "Your lesson couldn't be read just now. Nothing was sent.";

/** The state of the card's place in review: only "new" may be rewritten. */
async function stateOf(client: TypedClient, userId: string, cardId: string): Promise<string | null | "failed"> {
  const { data, error } = await client.from("card_states").select("state").eq("card_id", cardId).eq("user_id", userId).maybeSingle();
  return error ? "failed" : (data?.state ?? null);
}

export async function rewriteScenario(client: TypedClient, userId: string, lessonId: string): Promise<MineResult> {
  // everything that can stop it is looked at BEFORE anything is paid for
  const lesson = await client
    .from("lessons")
    .select("id, title, core_claim, mechanism, action_template, books!inner(status, deleted_at)")
    .eq("id", lessonId)
    .eq("user_id", userId)
    .eq("status", "active")
    .eq("books.status", "ready")
    .is("books.deleted_at", null)
    .maybeSingle();
  if (lesson.error) return { status: "failed", message: COULD_NOT_LOOK };
  if (!lesson.data?.core_claim?.trim()) return { status: "gone" };
  const found = await client.from("cards").select("id, suspended_at").eq("lesson_id", lessonId).eq("user_id", userId).eq("prompt_type", "application").order("suspended_at", { ascending: true, nullsFirst: true }).order("id", { ascending: true }).limit(1).maybeSingle();
  if (found.error) return { status: "failed", message: COULD_NOT_LOOK };
  if (!found.data) return { status: "gone" };
  if (found.data.suspended_at !== null) return { status: "paused" };
  const cardId = found.data.id;
  const before = await stateOf(client, userId, cardId);
  if (before === "failed") return { status: "failed", message: COULD_NOT_LOOK };
  if (before === null) return { status: "gone" };
  if (before !== "new") return { status: "answered" };
  let about;
  try {
    about = await loadAbout(client, userId);
  } catch {
    return { status: "failed", message: "What you wrote under About you couldn't be read just now. Nothing was sent." };
  }
  if (!about.available || isEmptyAbout(about.about)) return { status: "no_profile" };

  const idea = { title: lesson.data.title, core_claim: lesson.data.core_claim, mechanism: lesson.data.mechanism, action_template: lesson.data.action_template };
  const reply = await gatewayChat(
    client,
    userId,
    FEATURE,
    [
      { role: "system", content: scenarioSystemPrompt(about.about) },
      { role: "user", content: scenarioUserPrompt(idea, about.about) },
    ],
    { tier: "cheap", json: true, maxTokens: 400, timeoutMs: TIMEOUT_MS, retry: { maxAttempts: 1 } },
  );
  if (!reply.ok) {
    if (reply.monthlyCapBlocked) return { status: "limit", message: reply.message ?? "You've reached your AI budget this month." };
    if (reply.noKey) return { status: "no_key" };
    return { status: "failed", message: notSent(reply) ? `${NOT_SENT} The question is as it was.` : "Your AI provider didn't answer. The question is as it was." };
  }
  const card = reply.content ? readScenarioReply(reply.content, idea) : null;
  if (!card) return { status: "failed", message: "Your AI's question didn't pass the checks, so the question is as it was." };

  // the reply took a while: it may have been answered meanwhile. (Between this look and the save is a moment in which an answer could still slip in.)
  const after = await stateOf(client, userId, cardId);
  if (after === "failed") return { status: "failed", message: "Your AI answered, but the question couldn't be saved. It is as it was." };
  if (after !== "new") return { status: after === null ? "gone" : "answered" };
  const saved = await client.from("cards").update({ prompt: card.prompt, answer: card.answer }).eq("id", cardId).eq("user_id", userId).is("suspended_at", null).select("id");
  if (saved.error) return { status: "failed", message: "Your AI answered, but the question couldn't be saved. It is as it was." };
  return saved.data && saved.data.length > 0 ? { status: "rewritten" } : { status: "gone" };
}
