/**
 * The rules of a book's final test (card F7), as the screen says them. The DATABASE holds and applies them (supabase/migrations/20261203000400_book_tests.sql):
 * change both together; the database test compares what the two say.
 */
export const MIN_IDEAS = 3;
export const MAX_QUESTIONS = 12;
export const WAIT_HOURS = 24;
/** Good (3) or Easy (4) counts: the same line a scenario question waits for (session/level-up.ts). */
export const GOT_IT_RATING = 3;
/** 8 in 10, rounded up: of the ideas to be learned, and of the answers to pass. */
export const eightInTen = (n: number) => Math.ceil((n * 8) / 10);
export const questionsFor = (learned: number) => Math.min(learned, MAX_QUESTIONS);
