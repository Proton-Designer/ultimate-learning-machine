/**
 * Which ideas of a book say nearly the same, BY WORDS ONLY (no AI request, no embeddings). It marks, never removes. Its limit: two ideas worded very
 * differently ("avoid scattering your efforts", "focus on one business at a time") are not seen as alike.
 */
export interface Worded {
  title: string;
  claim: string | null;
}

const COMMON = new Set(
  "about after all also and any are because been before being both but can cannot could does done dont each even every for from had has have how into its itself just more most must never not now off once one only other our out over own same should some such than that the their them then there these they this those through too under until upon very was were what when where which while who whom why will with without would you your yourself".split(" "),
);

/** The words that carry meaning, each cut to its first six letters, so "honest" and "honesty" or "profit" and "profitable" count as one. */
export function stems(text: string): Set<string> {
  const words = text.toLowerCase().replace(/['’]/g, "").match(/\p{L}+/gu) ?? [];
  return new Set(words.filter((w) => w.length > 2 && !COMMON.has(w)).map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w).slice(0, 6)));
}

const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;
/** Twice the shared words over all words: 1 = the same words, 0 = none shared. */
const overlap = (a: Set<string>, b: Set<string>) => (a.size + b.size === 0 ? 0 : (2 * shared(a, b)) / (a.size + b.size));

export interface Stemmed {
  title: Set<string>;
  all: Set<string>;
}
export const stemmed = ({ title, claim }: Worded): Stemmed => ({ title: stems(title), all: stems(`${title} ${claim ?? ""}`) });

/** Alike: nearly the same title; or title and claim mostly the same words; or titles that share a word and claims that share a good part. */
export function alike(a: Stemmed, b: Stemmed): boolean {
  const inTitles = shared(a.title, b.title);
  if (inTitles >= 2 && overlap(a.title, b.title) >= 0.6) return true;
  const inAll = shared(a.all, b.all);
  const part = overlap(a.all, b.all);
  return (inAll >= 4 && part >= 0.5) || (inTitles >= 1 && inAll >= 3 && part >= 0.35);
}
