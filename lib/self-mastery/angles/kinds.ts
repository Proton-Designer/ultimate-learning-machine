/** The four ways to get more on an idea (card F17): their names, their limits, and what a saved one holds. Pure: the screen and the server use it. */
import { countWords } from "@/lib/self-mastery/reading-time";

export const KINDS = ["full", "analogy", "example", "limits"] as const;
export type Kind = (typeof KINDS)[number];
export const isKind = (value: unknown): value is Kind => KINDS.includes(value as Kind);

export const KIND_LABEL: Record<Kind, string> = { full: "Full lesson", analogy: "Analogy", example: "Worked example", limits: "When this doesn't work" };

/** The parts of a full lesson, in reading order. */
export const FULL_PARTS = ["why", "idea", "example", "use"] as const;
export const PART_LABEL: Record<(typeof FULL_PARTS)[number], string> = { why: "Why it matters", idea: "The idea in plain words", example: "An example", use: "How to use it" };

/** What is kept: fewer or more words than this and nothing is saved. A full lesson reads in about 1 to 5 minutes. */
export const WORD_LIMITS: Record<Kind, readonly [number, number]> = { full: [300, 1000], analogy: [30, 250], example: [50, 450], limits: [30, 350] };
/** Characters of all the text of one answer. The database holds a little more (the stored form). */
export const MAX_CHARS = 15_000;

export type Angle = { kind: "full"; parts: Record<(typeof FULL_PARTS)[number], string> } | { kind: Exclude<Kind, "full">; text: string };

export const textsOf = (angle: Angle): string[] => (angle.kind === "full" ? FULL_PARTS.map((p) => angle.parts[p]) : [angle.text]);
export const wordsOf = (angle: Angle) => countWords(textsOf(angle));

/** A stored or answered value as an angle of this kind, or null when a part is missing or empty. Word limits are not looked at here. */
export function shapeAngle(kind: Kind, value: unknown, clean: (text: string) => string = (t) => t.trim()): Angle | null {
  const held = (value ?? {}) as Record<string, unknown>;
  const read = (key: string) => {
    const text = held[key];
    return typeof text === "string" ? clean(text) : "";
  };
  if (kind === "full") {
    const parts = { why: read("why"), idea: read("idea"), example: read("example"), use: read("use") };
    return FULL_PARTS.every((p) => parts[p]) ? { kind, parts } : null;
  }
  const text = read("text");
  return text ? { kind, text } : null;
}

export const contentOf = (angle: Angle): Record<string, string> => (angle.kind === "full" ? { ...angle.parts } : { text: angle.text });
