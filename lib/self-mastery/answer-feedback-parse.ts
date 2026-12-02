/**
 * Reads the model's reply to the answer-feedback prompt. Pure (no server code), so it is tested directly.
 *
 * A model that ignores the format must degrade to "feedback without a rating", never to a wrong rating: an invented
 * number would feed a real review grade and corrupt the schedule, which is far worse than showing no suggestion.
 */

export interface AnswerFeedback {
  feedback: string;
  suggestedRating: 1 | 2 | 3 | 4 | null;
}

export function parseFeedback(raw: string): AnswerFeedback {
  const match = raw.match(/RATING:\s*([1-4])\b/i);
  const suggested = match ? (Number(match[1]) as 1 | 2 | 3 | 4) : null;
  const feedback = raw.replace(/RATING:\s*[1-4]\b/i, "").trim();
  return { feedback: feedback || raw.trim(), suggestedRating: suggested };
}
