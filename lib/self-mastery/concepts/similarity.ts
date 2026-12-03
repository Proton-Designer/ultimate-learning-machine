/**
 * "Are these two ideas, from two different books, the same idea?" (card F3, the concept map.) Pure functions, no AI call.
 *
 * WHY WORDS FIRST: the book pipeline stores embeddings only for book passages. A lesson's own vector exists only for books processed since card F3, and only
 * when the person has an embeddings key. So the map has to work from the words, and uses vectors as extra evidence when both lessons have one from the same model.
 *
 * THE SAFE MISTAKE is leaving two entries apart. Merging two ideas that only sound alike hides one of them, so every rule here leans towards "not the same":
 * a high word limit, vetoes (one is negated and the other is not; they use opposite words; they name different numbers), and vectors never merge on their own.
 * The word limit was chosen on made-up pairs (`__tests__/pairs.ts`); how often it is wrong is printed by the test and written in the card notes.
 */

/** Jaccard overlap of the content words of title + claim at or above which two ideas are the same. */
export const WORD_LIMIT = 0.4;
/** Cosine similarity of two lesson vectors (same model) needed to merge on meaning. NOT measured on real vectors: stricter than the pipeline's own 0.86. */
export const VECTOR_LIMIT = 0.9;
/** ...and even then some words must be shared: vectors alone never merge. */
export const VECTOR_WORD_FLOOR = 0.12;

export interface Idea {
  title: string;
  claim: string;
  vector: number[] | null;
  /** "provider:model" of the vector: vectors of different models are never compared. */
  vectorModel: string | null;
}

const STOP = new Set(
  "a an and are as at be been before being but by can do does for from had has have how if in into is it its of on one or so than that the their them then there these they this those to too was were what when where which while who why will with you your yourself we our us i he she his her my me do's".split(" "),
);

const NEGATIONS = new Set(["not", "never", "no", "avoid", "without", "stop", "cannot", "nothing", "neither", "nor"]);

/** Word pairs that turn an idea into its opposite while leaving almost every other word the same. */
const OPPOSITES: readonly (readonly [string, string])[] = [
  ["high", "low"], ["higher", "lower"], ["raise", "lower"], ["increase", "decrease"], ["increase", "reduce"], ["add", "remove"], ["more", "less"], ["more", "fewer"],
  ["first", "last"], ["early", "late"], ["fast", "slow"], ["quickly", "slowly"], ["buy", "sell"], ["short", "long"], ["big", "small"], ["win", "lose"],
  ["open", "closed"], ["yes", "no"], ["good", "bad"], ["new", "current"], ["new", "existing"], ["start", "finish"], ["up", "down"],
];

/** Every word of the text, lower case, with "don't" and "can't" opened up. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\bcan['’]t\b/g, "cannot")
    .replace(/n['’]t\b/g, " not")
    .replace(/['’]s\b/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** A rough stem: enough to match "spacing"/"spaced"/"space" and "questions"/"question". Not a language library on purpose. */
export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  if (w.length > 3 && w[w.length - 1] === w[w.length - 2] && !/[aeiouls]/.test(w[w.length - 1]!)) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

export function contentWords(text: string): Set<string> {
  return new Set(words(text).filter((w) => !STOP.has(w) && !NEGATIONS.has(w)).map(stem));
}

export function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared / (a.size + b.size - shared);
}

export interface Prepared {
  idea: Idea;
  content: Set<string>;
  all: Set<string>;
  negated: boolean;
  numbers: string;
  exact: string;
}

export function prepare(idea: Idea): Prepared {
  const text = `${idea.title}. ${idea.claim}`;
  const all = words(text);
  return {
    idea,
    content: contentWords(text),
    all: new Set(all),
    negated: all.some((w) => NEGATIONS.has(w)),
    numbers: [...new Set(all.filter((w) => /^\p{N}+$/u.test(w)))].sort().join(" "),
    exact: all.join(" "),
  };
}

function opposed(a: Prepared, b: Prepared): boolean {
  const only = (x: Prepared, y: Prepared, w: string, other: string) => x.all.has(w) && !x.all.has(other) && y.all.has(other) && !y.all.has(w);
  return OPPOSITES.some(([l, r]) => only(a, b, l, r) || only(b, a, l, r));
}

export function vetoed(a: Prepared, b: Prepared): boolean {
  if (a.negated !== b.negated) return true;
  if (a.numbers !== "" && b.numbers !== "" && a.numbers !== b.numbers) return true;
  return opposed(a, b);
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na === 0 || nb === 0 ? 0 : dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Why two ideas count as one, or null when they stay apart. */
export function sameIdea(a: Prepared, b: Prepared): "words" | "meaning" | null {
  if (a.exact !== "" && a.exact === b.exact) return "words";
  if (vetoed(a, b)) return null;
  const shared = overlap(a.content, b.content);
  if (shared >= WORD_LIMIT) return "words";
  const x = a.idea;
  const y = b.idea;
  if (x.vector && y.vector && x.vectorModel !== null && x.vectorModel === y.vectorModel && shared >= VECTOR_WORD_FLOOR && cosine(x.vector, y.vector) >= VECTOR_LIMIT) return "meaning";
  return null;
}
