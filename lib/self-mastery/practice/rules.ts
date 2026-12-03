/** Role-play practice of a lesson (card F21). Shared by the screen and the server. */
export const TURNS_MAX = 10;
export const SITUATION_MAX = 500;
export const SAY_MAX = 1000;
export const REPLY_MAX = 1500;
export const POINTS_MAX = 4;
export const POINT_CHARS = 400;

export interface Line {
  who: "you" | "them";
  text: string;
}
export interface Point {
  point: string;
  /** The person's own words, or empty. */
  quote: string;
}
export type Refused = { status: "blocked" | "limit" | "failed"; message: string };
export type TurnResult = { status: "said"; reply: string } | Refused;
export type FeedbackResult = { status: "feedback"; well: Point[]; missed: Point[]; tryThis: string; leftOut: number } | Refused;

export const SITUATIONS = [
  ["A request that gets pushback", "I am asking my manager for something and expect them to push back."],
  ["A sales call", "I am on a sales call with a buyer who says the price is too high."],
  ["A hard conversation", "I have to tell a colleague that their work has been late."],
] as const;

export const COST_WORDS = `Each turn is one request to your own AI with your key, at most ${TURNS_MAX} turns, and the feedback is one more. They count against your monthly limit.`;
export const KEPT_WORDS = "ULM doesn't store what you or the AI write here: close it and it is gone. Your AI provider receives it, with this lesson.";
export const PLAYING_WORDS = "The other side is an AI playing a part. It is not a real person, and it and its feedback can be wrong.";
