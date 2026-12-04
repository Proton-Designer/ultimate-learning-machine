import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { gatewayChat } from "@/lib/ai/gateway";
import { NOT_SENT, notSent } from "@/lib/ai/not-sent";
import { replyJson } from "@/lib/ai/json-text";
import { readIdeaExample } from "@/lib/self-mastery/ingestion/idea-example";
import { saveIdeaExample } from "@/lib/self-mastery/ingestion/idea-example-store";
import { ENTAILMENT_SYSTEM_PROMPT, GENERATE_CARDS_SYSTEM_PROMPT, GatewayLlmProvider } from "@/lib/self-mastery/ingestion/llm/gateway-provider";
import type { CandidateLesson, GeneratedCard } from "@/lib/self-mastery/ingestion/llm/types";
import { storable } from "@/lib/self-mastery/storable-text";
import type { Database } from "@/lib/supabase/database.types";

type TypedClient = SupabaseClient<Database>;

/**
 * "Add this idea": one idea of a finished book that was found but not chosen. At most TWO requests to the person's own AI for one press, inside their monthly
 * limit (gatewayChat holds it): is the idea supported by its quote (the same check every idea gets), then its questions. Never a restart of the book's
 * processing: that remakes the cards of ideas already studied.
 */
export const FEATURE = "self-mastery-more-ideas";
/** The page that runs the action may take 60 s; both requests together stay under it. */
export const CHECK_TIMEOUT_MS = 15_000;
export const CARDS_TIMEOUT_MS = 25_000;

export type AddResult = { status: "added" | "rejected" | "gone" | "no_key" } | { status: "limit" | "failed"; message: string };

/** The JSON object in the AI's answer, or null. Read as processing reads these same answers: some AIs put a sentence before or after it. */
function readObject(content: string | undefined | null): Record<string, unknown> | null {
  try {
    const json: unknown = JSON.parse(replyJson(content ?? ""));
    return typeof json === "object" && json !== null && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

type Asked = { object: Record<string, unknown> | null } | { stop: AddResult };
async function ask(client: TypedClient, userId: string, system: string, user: string, maxTokens: number, timeoutMs: number, second: boolean): Promise<Asked> {
  const reply = await gatewayChat(
    client,
    userId,
    FEATURE,
    [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    { json: true, maxTokens, thinking: false, effort: "minimal", tier: "cheap", timeoutMs, retry: { maxAttempts: 1 } },
  );
  if (reply.ok) return { object: readObject(reply.content) };
  if (reply.monthlyCapBlocked) return { stop: { status: "limit", message: reply.message ?? "You've reached your AI budget this month." } };
  if (reply.noKey) return { stop: { status: "no_key" } };
  if (notSent(reply)) return { stop: { status: "failed", message: second ? "The check was made, but the request for questions wasn't sent. The idea wasn't added." : `${NOT_SENT} The idea wasn't added.` } };
  return { stop: { status: "failed", message: "Your AI provider didn't answer. The idea wasn't added." } };
}

const UNREADABLE = "Your AI's answer was incomplete or unreadable, so the idea wasn't added.";
const NOT_SAVED = "Your AI answered, but the idea couldn't be saved. Try again.";

export async function addIdea(client: TypedClient, userId: string, lessonId: string): Promise<AddResult> {
  // everything that can stop it is looked at BEFORE anything is paid for
  const { data: lesson, error } = await client
    .from("lessons")
    .select("id, book_id, rank, title, core_claim, mechanism, action_template, evidence_strength, provenance_quote, page_ref, source_chunk_id, books!inner(status, deleted_at)")
    .eq("id", lessonId)
    .eq("user_id", userId)
    .eq("status", "archived")
    .eq("books.status", "ready")
    .is("books.deleted_at", null)
    .maybeSingle();
  if (error) return { status: "failed", message: "The idea couldn't be read just now. Nothing was sent." };
  if (!lesson) return { status: "gone" };

  const check = await ask(client, userId, ENTAILMENT_SYSTEM_PROMPT, GatewayLlmProvider.entailmentUserPrompt({ claim: lesson.core_claim ?? "", quote: lesson.provenance_quote }), 220, CHECK_TIMEOUT_MS, false);
  if ("stop" in check) return check.stop;
  const verdict = check.object?.["verdict"];
  if (verdict === "CONTRADICTS" || verdict === "UNRELATED") {
    const { error: rejectError } = await client.from("lessons").update({ status: "rejected", rank: null }).eq("id", lesson.id).eq("user_id", userId).eq("status", "archived");
    return rejectError ? { status: "failed", message: "Your AI found that the quote doesn't support this idea, but that couldn't be saved. The idea wasn't added." } : { status: "rejected" };
  }
  if (verdict !== "SUPPORTS") return { status: "failed", message: UNREADABLE };

  const candidate: CandidateLesson = {
    title: lesson.title,
    coreClaim: lesson.core_claim ?? "",
    mechanism: lesson.mechanism ?? "",
    actionTemplate: lesson.action_template ?? "",
    evidenceStrength: lesson.evidence_strength ?? "author_anecdote",
    provenanceQuote: lesson.provenance_quote,
    pageRef: lesson.page_ref ?? 0,
    sourceChunkId: lesson.source_chunk_id ?? "",
  };
  const asked = await ask(client, userId, GENERATE_CARDS_SYSTEM_PROMPT, GatewayLlmProvider.generateCardsUserPrompt(candidate), 750, CARDS_TIMEOUT_MS, true);
  if ("stop" in asked) return asked.stop;
  const fields = asked.object;
  const whole = fields && ["free_recall_prompt", "application_prompt", "application_answer", "why_prompt"].every((k) => typeof fields[k] === "string");
  if (!whole) return { status: "failed", message: UNREADABLE };
  const cards = GatewayLlmProvider.finalizeCards(GatewayLlmProvider.buildCardCandidates(fields as Record<string, string>, candidate).passing, candidate)
    .map((c) => ({ ...c, prompt: storable(c.prompt), answer: storable(c.answer) }))
    .filter((c) => c.prompt.trim() && c.answer.trim());
  if (cards.length === 0) return { status: "failed", message: "None of the questions your AI wrote passed the checks, so the idea wasn't added." };
  const added = await save(client, userId, lesson, cards);
  // after the idea is in: its example is an extra and never undoes it
  const example = readIdeaExample(fields["example"], candidate.provenanceQuote);
  if (added.status === "added" && example) await saveIdeaExample(client, userId, lesson.id, example);
  return added;
}

async function save(client: TypedClient, userId: string, lesson: { id: string; book_id: string; rank: number | null }, cards: GeneratedCard[]): Promise<AddResult> {
  const { data: last, error: lastError } = await client.from("lessons").select("rank").eq("user_id", userId).eq("book_id", lesson.book_id).not("rank", "is", null).order("rank", { ascending: false }).limit(1).maybeSingle();
  if (lastError) return { status: "failed", message: NOT_SAVED };
  // Two presses at once: only one of them finds the idea still archived, the other stops here and touches nothing.
  const { data: won, error: wonError } = await client
    .from("lessons")
    .update({ status: "active", rank: lesson.rank ?? (last?.rank ?? -1) + 1 })
    .eq("id", lesson.id)
    .eq("user_id", userId)
    .eq("status", "archived")
    .select("id");
  if (wonError) return { status: "failed", message: NOT_SAVED };
  if (!won || won.length === 0) return { status: "gone" };

  // Cards an earlier try could neither finish nor take back. They have no place in review, so none was ever answered; without this they would come twice.
  const { error: oldError } = await client.from("cards").delete().eq("user_id", userId).eq("lesson_id", lesson.id);
  if (oldError) {
    const { error: undoError } = await client.from("lessons").update({ status: "archived", rank: lesson.rank }).eq("id", lesson.id).eq("user_id", userId);
    return { status: "failed", message: undoError ? "The idea was added, but its questions couldn't be saved." : NOT_SAVED };
  }
  const { data: made, error: cardsError } = await client
    .from("cards")
    .insert(cards.map((c, i) => ({ lesson_id: lesson.id, book_id: lesson.book_id, user_id: userId, prompt_type: c.promptType, prompt: c.prompt, answer: c.answer, sort_order: i })))
    .select("id");
  const ids = (made ?? []).map((c) => c.id);
  const statesError = cardsError
    ? cardsError
    : (await client.from("card_states").insert(ids.map((id) => ({ card_id: id, user_id: userId, book_id: lesson.book_id, state: "new" as const })))).error;
  if (statesError) {
    // back to how it was: an idea without cards must not look added
    if (ids.length > 0) await client.from("cards").delete().eq("user_id", userId).in("id", ids);
    const { error: undoError } = await client.from("lessons").update({ status: "archived", rank: lesson.rank }).eq("id", lesson.id).eq("user_id", userId);
    return { status: "failed", message: undoError ? "The idea was added, but its questions couldn't be saved." : NOT_SAVED };
  }
  // the library's number of ideas; a wrong number there must not undo an added idea
  const { count } = await client.from("lessons").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("book_id", lesson.book_id).eq("status", "active");
  if (count !== null) await client.from("books").update({ lesson_count: count }).eq("id", lesson.book_id).eq("user_id", userId);
  return { status: "added" };
}
