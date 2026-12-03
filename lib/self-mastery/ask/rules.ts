/** Ask the library (card F18): the limits and the words both sides use. Pure. */
export const QUESTION_MAX = 500;
export const PASSAGES_MAX = 8;
/** Characters of a passage the AI sees. */
export const PASSAGE_CHARS = 1500;
/** Earlier questions and answers sent with a follow-up. */
export const TURNS_SENT = 3;
export const TURN_ANSWER_CHARS = 1500;
export const CLAIMS_MAX = 12;
export const CLAIM_CHARS = 600;

export interface Turn {
  question: string;
  answer: string;
}
export interface Source {
  n: number;
  bookTitle: string;
  place: string;
  href: string;
  /** Opens at the passage in the reader; otherwise the link goes to the book's page. */
  inReader: boolean;
  text: string;
}
export interface Claim {
  text: string;
  from: number[];
}
export type Found = "meaning" | "words" | "both";
export type AskResult =
  | { status: "answered"; claims: Claim[]; sources: Source[]; leftOut: number; found: Found }
  | { status: "none" }
  | { status: "blocked"; blocker: "no_key" | "no_question" }
  | { status: "limit" | "failed"; message: string };

const STOP = new Set(
  "about above after again against also because been before being below between both cannot could does doing down during each from further have having here into itself just more most much must myself once only other ours over same should some such than that their theirs them then there these they thing things this those through under until very want was were what when where which while whom will with would your yours book books idea ideas author authors say says tell explain give".split(" "),
);

/** The words of a question worth looking for: four letters or more, not everyday ones; at most six. */
export function keywords(question: string): string[] {
  const words = question.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
  return [...new Set(words.filter((w) => !STOP.has(w)))].slice(0, 6);
}
