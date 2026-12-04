// The jobs the phone asks the web server to do (AI keys, an example from your world, the AI's suggestion for a recall's marks, feedback on a
// typed answer, check-ins and "Try this"), each ending in the web's words. The result shapes are written out here: importing them from the web's server files would drag the AI
// packages into the phone's type check.
import { phoneAction } from "@/lib/api";
import type { ActionResult, Verdict } from "@/lib/promotions/types";
import type { AnswerFeedback } from "@/lib/self-mastery/answer-feedback-parse";
import type { FeedbackState } from "@/lib/self-mastery/feedback-notes";
import type { Mark } from "@/lib/self-mastery/recall/rules";

import { save, SLOW_SAVE_TIMEOUT_MS } from "./save";

/** The request itself gives up a little after the screen has, so the screen's words are the ones about no answer. */
const slow = <T>(action: string, args: unknown[]) => () => phoneAction<T>(action, args, { timeoutMs: SLOW_SAVE_TIMEOUT_MS + 5_000 });

// ── AI keys (components/settings/api-key-settings) ──
export interface KeyResult {
  ok: boolean;
  message: string;
}
const REQUEST_FAILED = "That didn't go through. Try again.";

async function keyAction(action: string, args: unknown[]): Promise<KeyResult> {
  const out = await save(slow<KeyResult>(action, args), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: REQUEST_FAILED });
  return out.ok ? out.value : { ok: false, message: out.message };
}
/** The server checks the key with the provider, then stores it encrypted. The phone keeps no copy. */
export const connectKey = (provider: string, key: string) => keyAction("saveApiKey", [{ provider, key }]);
export const testKey = (provider: string) => keyAction("testStoredKey", [provider, "cheap"]);
export const removeKey = (provider: string) => keyAction("removeApiKey", [provider]);

// ── Example from my world (components/self-mastery/own-example) ──
type ExampleResult = { status: "made"; example: string } | { status: "blocked"; blocker: string } | { status: "limit" | "failed"; message: string };
const EXAMPLE_BLOCKERS: Record<string, string> = {
  not_set_up: "Examples from your world aren't set up on this server yet. Nothing was sent.",
  no_profile: "There is nothing under About you in Settings, so nothing was sent.",
  no_lesson: "This lesson isn't available any more. Nothing was sent.",
  no_key: "Making an example needs your own AI key. You can add one in Settings. Nothing was sent.",
};
export const EXAMPLE_NO_ANSWER = "ULM didn't answer in time, so we can't tell whether an example was made. Come back to this screen to see.";

/** One request to the person's own AI, only on their press. */
export async function makeExample(lessonId: string): Promise<{ ok: true; example: string } | { ok: false; message: string }> {
  const out = await save(slow<ExampleResult>("makeOwnExample", [lessonId]), {
    timeoutMs: SLOW_SAVE_TIMEOUT_MS,
    failedMessage: EXAMPLE_NO_ANSWER,
    messages: { timeout: EXAMPLE_NO_ANSWER, unreachable: EXAMPLE_NO_ANSWER },
  });
  if (!out.ok) return { ok: false, message: out.message };
  const r = out.value;
  if (r.status === "made") return { ok: true, example: r.example };
  return { ok: false, message: r.status === "blocked" ? (EXAMPLE_BLOCKERS[r.blocker] ?? EXAMPLE_NO_ANSWER) : r.message };
}

export async function removeExample(lessonId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const out = await save(
    async () => {
      const r = await phoneAction<{ ok: boolean }>("removeOwnExample", [lessonId]);
      if (!r.ok) throw new Error("not removed");
      return r;
    },
    { failedMessage: "Couldn't remove it. Try again." },
  );
  return out.ok ? { ok: true } : { ok: false, message: out.message };
}

// ── the AI's suggestion for a recall's marks (components/self-mastery/recall-compare) ──
type SuggestResult = { status: "suggested"; suggestions: Record<string, Mark>; asked: number } | { status: "blocked"; blocker: string } | { status: "limit" | "failed"; message: string };
export const SUGGEST_NO_ANSWER = "No suggestion came back. Nothing was marked.";
const SUGGEST_BLOCKERS: Record<string, string> = {
  no_recall: "This recall isn't available any more. Nothing was sent.",
  no_key: "A suggestion needs your own AI key. You can add one in Settings. Nothing was sent.",
};

/** Nothing is marked by this: the answer is a suggestion the person accepts or not. */
export async function suggestMarks(bookId: string, recallId: string): Promise<{ ok: true; suggestions: Record<string, Mark>; asked: number } | { ok: false; message: string }> {
  const out = await save(slow<SuggestResult>("suggestRecallMarks", [bookId, recallId]), {
    timeoutMs: SLOW_SAVE_TIMEOUT_MS,
    failedMessage: SUGGEST_NO_ANSWER,
    messages: { timeout: SUGGEST_NO_ANSWER, unreachable: SUGGEST_NO_ANSWER },
  });
  if (!out.ok) return { ok: false, message: out.message };
  const r = out.value;
  if (r.status === "suggested") return { ok: true, suggestions: r.suggestions, asked: r.asked };
  return { ok: false, message: r.status === "blocked" ? (SUGGEST_BLOCKERS[r.blocker] ?? SUGGEST_NO_ANSWER) : r.message };
}

// ── AI feedback on a typed answer (the session) ──
export type { AnswerFeedback, FeedbackState };
/** No AI key but a connected agent: the attempt is saved for it. */
type Queued = { queued: true };
/** null = none (no key, a provider error, a limit): the screen then shows nothing. */
export const answerFeedback = (cardId: string, answer: string) => phoneAction<AnswerFeedback | Queued | null>("getAnswerFeedback", [cardId, answer]);
export const cardFeedback = (cardId: string) => phoneAction<FeedbackState>("getCardFeedbackState", [cardId]);
export const markFeedbackSeen = (noteIds: string[]) => phoneAction<void>("markCardFeedbackSeen", [noteIds]);

// ── check-ins and "Try this" (components/promotions): the screen saves these through data/save.ts ──
export const sendVerdict = (input: { promotionId: string; verdict: Verdict; reason: string; answered: number }) => phoneAction<ActionResult>("recordVerdict", [input]);
export const sendPromotion = (input: { lessonId: string; cue: string; action: string }) => phoneAction<ActionResult<{ promotionId: string }>>("promoteLesson", [input]);
