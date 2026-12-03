import { cutWhole, storable } from "./storable-text";

/** The AI's grade of an explanation: one of three, with one sentence why. It is shown with the feedback and nothing else: it is not saved and moves no date or score. Pure. */
export const GRADES = ["got_it", "almost", "not_yet"] as const;
export type GradeMark = (typeof GRADES)[number];
export const GRADE_WORDS: Record<GradeMark, string> = { got_it: "Got it", almost: "Almost", not_yet: "Not yet" };
export const MAX_WHY_CHARS = 300;

export interface Grade {
  mark: GradeMark;
  why: string;
}

/** The grade in the AI's answer, or null when there is none to be read: anything but exactly one of the three words, or no sentence with it. Never guessed. */
export function readGrade(mark: unknown, why: unknown): Grade | null {
  if (!GRADES.includes(mark as GradeMark) || typeof why !== "string") return null;
  const text = storable(why).replace(/\s+/g, " ").trim();
  if (!text) return null;
  return { mark: mark as GradeMark, why: text.length > MAX_WHY_CHARS ? `${cutWhole(text, MAX_WHY_CHARS - 1).trimEnd()}…` : text };
}
