/**
 * The house tour's quiz: "What comes after <place>?" with four place names to pick from. Pure; the random source is passed in, so tests are
 * deterministic. Two clean passes in a row (no wrong answer) and the person knows the house.
 */

export interface QuizQuestion {
  /** The place asked about. */
  place: string;
  /** The place that comes right after it: the right answer. */
  answer: string;
  /** Four place names, the answer among them, in random order. */
  choices: string[];
}

/** Questions in one pass. */
export const QUESTIONS_PER_PASS = 10;
/** Clean passes in a row that count as knowing the house. */
export const CLEAN_PASSES = 2;
const CHOICES = 4;

/** A random whole number from 0 to below `n`. */
const pick = (n: number, random: () => number) => Math.min(n - 1, Math.floor(random() * n));

/** A shuffled copy (Fisher-Yates). */
export function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = pick(i + 1, random);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * One pass: `count` questions drawn at random (no pair twice) from the places' pairs in walking order (place i, then place i + 1). Each question
 * has the right next place and three other places, never the place asked about.
 */
export function makeQuiz(places: readonly string[], random: () => number = Math.random, count: number = QUESTIONS_PER_PASS): QuizQuestion[] {
  if (places.length < CHOICES) throw new Error(`a quiz needs at least ${CHOICES} places`);
  const pairs = Array.from({ length: places.length - 1 }, (_, i) => i);
  return shuffle(pairs, random)
    .slice(0, Math.min(count, pairs.length))
    .map((i) => {
      const place = places[i]!;
      const answer = places[i + 1]!;
      const others = shuffle(
        places.filter((_, j) => j !== i && j !== i + 1),
        random,
      ).slice(0, CHOICES - 1);
      return { place, answer, choices: shuffle([answer, ...others], random) };
    });
}
