"use server";

import { requireUser } from "@/lib/supabase/auth";
import { gatewayChat } from "@/lib/ai/gateway";
import { routeAiRequest } from "@/lib/agent-jobs/route";
import { enqueueAgentJobCore } from "@/lib/agent-jobs/core";
import { getFeedbackState, markFeedbackNotesSeen, type FeedbackState } from "@/lib/self-mastery/feedback-notes";
import { parseFeedback, type AnswerFeedback } from "@/lib/self-mastery/answer-feedback-parse";
import { ANSWER_MAX_CHARS, idInput, idListInput, textInput } from "@/lib/self-mastery/action-input";

/**
 * Written feedback on a typed review answer: what a person's own AI key unlocks in the session.
 *
 * NULL IS THE NORMAL ANSWER. No key, provider down, rate limited, spend limit reached, malformed reply: every one of
 * those returns null and the session goes on exactly as without this feature. The person grades their own recall;
 * this is a second opinion, never a gate, and it must never block or delay a grade or appear as an error.
 *
 * CALLED ONLY AFTER REVEAL. It sends the correct answer to a third party, so calling it before the person commits
 * would both leak the answer and break the reveal-on-commit rule the session is built on.
 */

/** No AI key but a connected agent: the attempt is saved and the agent's feedback attaches to the card when it arrives ("feedback later"). */
export interface AnswerFeedbackQueued {
  queued: true;
}

const SYSTEM = [
  "You give brief, concrete feedback on a learner's attempt to recall a fact.",
  "Compare their attempt to the correct answer.",
  "Two sentences maximum. Address the learner as 'you'. No preamble, no praise padding.",
  "Say specifically what they got right and what they missed.",
  "Then on a final line, exactly: RATING: n",
  "where n is 1 (forgot), 2 (hard), 3 (good), or 4 (easy).",
].join(" ");

export async function getAnswerFeedback(cardId: string, userAnswer: string): Promise<AnswerFeedback | AnswerFeedbackQueued | null> {
  // Who is asking comes first: a signed-out visitor is refused whatever they send (even a blank).
  const { supabase, userId } = await requireUser();

  // The answer is cut to ANSWER_MAX_CHARS before it goes anywhere (the model call and the queue alike); a value that is not text is blank.
  const attempt = textInput(userAnswer, ANSWER_MAX_CHARS);
  if (!attempt) return null; // nothing to compare; a blank is an honest "I don't know"
  const card = idInput(cardId);
  if (!card) return null;

  // Scoped to the caller's own card here and by row-level security, so a guessed id yields nothing.
  const { data, error } = await supabase
    .from("cards")
    .select("prompt, answer")
    .eq("id", card)
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data?.answer) return null;

  // No key but a connected agent: queue it. Never a gate: the grade buttons are already live and the feedback arrives later.
  if ((await routeAiRequest(supabase, userId, new Date())) === "queue") {
    try {
      await enqueueAgentJobCore(supabase, {
        kind: "self_mastery.answer_feedback",
        subjectId: card,
        input: { prompt: data.prompt, answer: data.answer, attempt },
      });
      return { queued: true };
    } catch {
      return null; // queue full or the like: the normal "no feedback" answer, never an error
    }
  }

  // Through the gateway (lib/ai/gateway.ts): model tier, the person's monthly spend limit, retry and usage logging
  // all apply. gatewayChat degrades to `ok: false` for every failure and never throws.
  const res = await gatewayChat(
    supabase,
    userId,
    "answer_feedback",
    [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: `Question: ${data.prompt}\nCorrect answer: ${data.answer}\nLearner's attempt: ${attempt}`,
      },
    ],
    { maxTokens: 220 },
  );
  if (!res.ok || !res.content) return null;

  return parseFeedback(res.content);
}

/** Feedback an agent attached to earlier answers on this card, and whether one is still on its way. Display-only, never a gate. */
export async function getCardFeedbackState(cardId: string): Promise<FeedbackState> {
  const { supabase, userId } = await requireUser();
  const card = idInput(cardId);
  if (!card) return { notes: [], pending: false };
  return getFeedbackState(supabase, userId, { subjectType: "card", subjectId: card });
}

/** The notes were shown: stop highlighting them as new. */
export async function markCardFeedbackSeen(noteIds: string[]): Promise<void> {
  const { supabase } = await requireUser();
  await markFeedbackNotesSeen(supabase, idListInput(noteIds));
}
