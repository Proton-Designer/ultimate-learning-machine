// Do the books agree? (card F20): what is sent, the reading of the AI's answer and which saved comparison belongs to an idea. Pure.
import { z } from "zod";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";

export const STANCES = ["agree", "partly", "clash"] as const;
export type Stance = (typeof STANCES)[number];
export const STANCE_WORDS: Record<Stance, string> = { agree: "They agree", partly: "They partly agree", clash: "They clash" };
export const isStance = (v: unknown): v is Stance => (STANCES as readonly unknown[]).includes(v);

/** The most lessons of one idea one request compares. */
export const MAX_LESSONS = 8;
export const MAX_REASON_CHARS = 240;

/** A comparison is filed under the smallest id of the lessons compared. */
export const anchorOf = (lessonIds: readonly string[]) => [...lessonIds].sort()[0]!;

const plain = (text: string) => text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

/** Every passage a reason puts in double quotes is in the text that was sent for that book (case, spacing and curly quotes aside; a closing . , ; : ! ? may differ). */
export function quotesAreSent(reason: string, sent: string): boolean {
  const have = plain(sent);
  const parts = plain(reason).split('"');
  // an odd number of marks leaves a quote that never closes
  if (parts.length % 2 === 0) return false;
  return parts.every((part, i) => i % 2 === 0 || have.includes(part.replace(/[\s.,;:!?]+$/, "")));
}

const Answer = z.object({ verdict: z.string(), books: z.array(z.object({ n: z.number(), reason: z.string() })) });

/**
 * The AI's answer about `sent.length` books (sent[i]: everything sent about book i+1), or null when it is not whole: one of the three verdicts, every book
 * exactly once with a reason, and no quoted words that were not sent for that book.
 */
export function readComparison(content: string, sent: readonly string[]): { stance: Stance; reasons: string[] } | null {
  const text = content.trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = Answer.safeParse(json);
  if (!parsed.success || !isStance(parsed.data.verdict) || parsed.data.books.length !== sent.length) return null;
  const reasons = new Array<string | undefined>(sent.length);
  for (const { n, reason } of parsed.data.books) {
    if (!Number.isInteger(n) || n < 1 || n > sent.length || reasons[n - 1] !== undefined) return null;
    const whole = storable(reason).replace(/\s+/g, " ").trim();
    // checked before it is cut, so a cut cannot hide where a quote ends
    if (!whole || !quotesAreSent(whole, sent[n - 1]!)) return null;
    reasons[n - 1] = whole.length > MAX_REASON_CHARS ? `${cutWhole(whole, MAX_REASON_CHARS - 1).trimEnd()}…` : whole;
  }
  return { stance: parsed.data.verdict, reasons: reasons as string[] };
}

export interface Comparison {
  stance: Stance;
  comparedAt: string;
  /** How many lessons were compared. A deleted lesson takes its reason with it, so the reasons alone don't say. */
  lessons: number;
  /** Lesson id -> the reason given about its book. */
  reasons: ReadonlyMap<string, string>;
}

/** The saved comparison of exactly these lessons, or null: one made before a lesson joined, left or was deleted from the idea is not shown. */
export function comparisonOf(lessonIds: readonly string[], byAnchor: ReadonlyMap<string, Comparison>): Comparison | null {
  const found = byAnchor.get(anchorOf(lessonIds));
  return found && found.lessons === lessonIds.length && lessonIds.every((id) => found.reasons.has(id)) ? found : null;
}
