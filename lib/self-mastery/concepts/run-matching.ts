import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { getUserEmbeddings, embeddingModelTag } from "@/lib/ai/embeddings";
import { gatewayChat } from "@/lib/ai/gateway";
import { COULD_NOT_READ, notSent } from "@/lib/ai/not-sent";
import { getAiPreference } from "@/lib/ai/preferences";
import { resolveStoredUserKey } from "@/lib/ai/resolve-key";
import type { LessonIdea } from "./build-concepts";
import { MAX_PAIRS_PER_RUN, PAIRS_PER_REQUEST, SYSTEM_PROMPT, closePairs, inBatches, questionFor, readAnswers } from "./ask";
import { fetchConceptLibrary, parseVector } from "./fetch-concepts";
import { storableVector } from "./idea-vector";
import { loadVerdicts, saveAiVerdicts } from "./matches";

type TypedClient = SupabaseClient<Database>;

/**
 * "Find matching ideas" (card F3b): only ever run because the person pressed the button, only with their own keys, inside their own monthly spending limit
 * (both the embeddings call and the question go through the app's usual guarded paths). Two steps: give the person's lessons a comparison vector where they
 * have none (or one from another model), then ask their AI about the close pairs. Everything read and written is the person's own: their lessons of ready,
 * visible books (the same reading as the map) and their own saved answers.
 */

export const FEATURE = "self-mastery-concept-match";
/** Small groups: one large request may be refused by the embeddings service (Google). */
export const VECTORS_PER_REQUEST = 20;
export const MAX_VECTORS_PER_RUN = 500;
/**
 * No new request is started after this long: the run says it was cut and the person can press again. Low enough that the last one still ends inside the page's
 * 60 s (a vector request may take 30 s, a question 20 s).
 */
export const TIME_BUDGET_MS = 25_000;

export type Blocker = "not_set_up" | "one_book" | "no_embeddings_key" | "no_key";

export type MatchPlan =
  | { ready: false; blocker: Blocker }
  /** What a run would use, said before it starts: at most this many requests to the person's own AI providers. */
  | { ready: true; lessonsWithoutVector: number; vectorRequests: number; questionRequests: number };

export type MatchResult =
  | { status: "blocked"; blocker: Blocker }
  | {
      status: "done" | "limit" | "failed";
      /** For "limit" and "failed": plain words about what stopped it. */
      message: string | null;
      vectorsAdded: number;
      asked: number;
      matched: number;
      /** Work is left: more close pairs or lessons without a vector than one run takes, or the run ran out of time. */
      more: boolean;
    };

async function embeddingModel(client: TypedClient, userId: string): Promise<string | null> {
  // the same fixed order getUserEmbeddings uses
  for (const provider of ["openai", "google"] as const) if (await resolveStoredUserKey(client, userId, provider)) return embeddingModelTag(provider);
  return null;
}

async function hasChatKey(client: TypedClient, userId: string): Promise<boolean> {
  const preference = await getAiPreference(client, userId);
  if (!preference.ok) return false;
  return (await resolveStoredUserKey(client, userId, preference.preference.provider)) !== null;
}

const needsVector = (l: LessonIdea, model: string) => !l.vector || l.vectorModel !== model;
/** What is embedded: the idea's one sentence (what book processing embeds), or its title when there is none. */
const textFor = (l: LessonIdea) => (l.claim || l.title).slice(0, 2000);

async function prepareRun(client: TypedClient, userId: string) {
  const { lessons } = await fetchConceptLibrary(client, userId);
  if (new Set(lessons.map((l) => l.bookId)).size < 2) return { blocker: "one_book" as const };
  const saved = await loadVerdicts(client, userId);
  if (!saved.available) return { blocker: "not_set_up" as const };
  const model = await embeddingModel(client, userId);
  if (!model) return { blocker: "no_embeddings_key" as const };
  if (!(await hasChatKey(client, userId))) return { blocker: "no_key" as const };
  return { blocker: null, lessons, verdicts: saved.verdicts, model };
}

/** Says what a run would use. Reads only; no call to any AI provider. */
export async function planMatching(client: TypedClient, userId: string): Promise<MatchPlan> {
  const ready = await prepareRun(client, userId);
  if (ready.blocker !== null) return { ready: false, blocker: ready.blocker };
  const without = ready.lessons.filter((l) => needsVector(l, ready.model)).length;
  return {
    ready: true,
    lessonsWithoutVector: without,
    vectorRequests: Math.ceil(Math.min(without, MAX_VECTORS_PER_RUN) / VECTORS_PER_REQUEST),
    questionRequests: Math.ceil(MAX_PAIRS_PER_RUN / PAIRS_PER_REQUEST),
  };
}

export async function runMatching(client: TypedClient, userId: string, now: () => number = Date.now): Promise<MatchResult> {
  const started = now();
  const ready = await prepareRun(client, userId);
  if (ready.blocker !== null) return { status: "blocked", blocker: ready.blocker };
  const { lessons, verdicts, model } = ready;
  const out = { vectorsAdded: 0, asked: 0, matched: 0, more: false };
  const late = () => now() - started >= TIME_BUDGET_MS;
  const stop = (status: "limit" | "failed", message: string): MatchResult => ({ status, message, ...out, more: true });

  const waiting = lessons.filter((l) => needsVector(l, model));
  if (waiting.length > MAX_VECTORS_PER_RUN) out.more = true;
  for (const batch of inBatches(waiting.slice(0, MAX_VECTORS_PER_RUN), VECTORS_PER_REQUEST)) {
    if (late()) {
      out.more = true;
      break;
    }
    const result = await getUserEmbeddings(client, userId, batch.map(textFor));
    if (result.status === "no_key") return { status: "blocked", blocker: "no_embeddings_key" };
    if (result.status !== "ok") return stop(/budget|spend/i.test(result.message) ? "limit" : "failed", result.message);
    const tag = embeddingModelTag(result.provider);
    for (const [i, lesson] of batch.entries()) {
      const embedding = storableVector(result.embeddings[i]);
      if (!embedding) return stop("failed", "The AI provider's answer couldn't be used.");
      const { error } = await client.from("lessons").update({ embedding, embedding_model: tag }).eq("id", lesson.lessonId).eq("user_id", userId);
      if (error) return stop("failed", "A result couldn't be saved.");
      lesson.vector = parseVector(embedding);
      lesson.vectorModel = tag;
      out.vectorsAdded += 1;
    }
  }

  const { pairs, found } = closePairs(lessons, verdicts);
  if (found > pairs.length) out.more = true;
  for (const batch of inBatches(pairs, PAIRS_PER_REQUEST)) {
    if (late()) {
      out.more = true;
      break;
    }
    const reply = await gatewayChat(
      client,
      userId,
      FEATURE,
      [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: questionFor(batch) },
      ],
      // the cheap model, whatever the person's own choice is for chat: this is bulk work. One try per question: the number of requests said on the screen must
      // hold when the provider is busy or silent too, and pressing again is the retry.
      { tier: "cheap", json: true, maxTokens: 60 + 20 * batch.length, temperature: 0, timeoutMs: 20_000, retry: { maxAttempts: 1 } },
    );
    if (!reply.ok) {
      if (reply.monthlyCapBlocked) return stop("limit", reply.message ?? "You've reached your AI budget this month.");
      if (reply.noKey) return { status: "blocked", blocker: "no_key" };
      if (notSent(reply)) return stop("failed", `${COULD_NOT_READ}, so a request wasn't sent to your AI.`);
      return stop("failed", "Your AI provider didn't answer.");
    }
    const answers = reply.content ? readAnswers(reply.content, batch) : null;
    if (!answers) return stop("failed", "Your AI's answer couldn't be read.");
    try {
      await saveAiVerdicts(client, userId, null, answers);
    } catch {
      return stop("failed", "A result couldn't be saved.");
    }
    out.asked += answers.length;
    out.matched += answers.filter((a) => a.same).length;
    if (answers.length < batch.length) out.more = true;
  }
  return { status: "done", message: null, ...out };
}
