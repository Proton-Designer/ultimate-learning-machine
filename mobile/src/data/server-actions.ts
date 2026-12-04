// The web actions the phone can't run itself (they need the server's keys): called on the web's phone route with the person's own sign-in.
import { phoneAction } from "@/lib/api";
import type { ActionResult, Verdict } from "@/lib/promotions/types";
import type { AnswerFeedback } from "@/lib/self-mastery/answer-feedback-parse";
import type { FeedbackState } from "@/lib/self-mastery/feedback-notes";

export type { AnswerFeedback, FeedbackState };
/** No AI key but a connected agent: the attempt is saved for it (answer-feedback-actions.ts AnswerFeedbackQueued, not imported: that file is server code). */
type Queued = { queued: true };

/** AI feedback on a typed answer; null = none (no key, a provider error, a limit): the screen then shows nothing. */
export const answerFeedback = (cardId: string, answer: string) => phoneAction<AnswerFeedback | Queued | null>("getAnswerFeedback", [cardId, answer]);
export const cardFeedback = (cardId: string) => phoneAction<FeedbackState>("getCardFeedbackState", [cardId]);
export const markFeedbackSeen = (noteIds: string[]) => phoneAction<void>("markCardFeedbackSeen", [noteIds]);
export const sendVerdict = (input: { promotionId: string; verdict: Verdict; reason: string; answered: number }) => phoneAction<ActionResult>("recordVerdict", [input]);
export const sendPromotion = (input: { lessonId: string; cue: string; action: string }) => phoneAction<ActionResult<{ promotionId: string }>>("promoteLesson", [input]);
