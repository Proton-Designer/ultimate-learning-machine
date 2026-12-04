import type { CardStateForStrength } from "@/lib/self-mastery/memory-strength";

export const STATE_COLUMNS = "card_id, state, stability, difficulty, due_at, reps, lapses, last_review_at, learning_steps";

export interface StateRow {
  card_id: string;
  state: "new" | "learning" | "review" | "relearning";
  stability: number | null;
  difficulty: number | null;
  due_at: string | null;
  reps: number;
  lapses: number;
  last_review_at: string | null;
  learning_steps: number;
}

/** A card with no state row counts as never reviewed (null): it is never left out of an average. */
export const toStrength = (row: StateRow | undefined): CardStateForStrength | null =>
  row
    ? { state: row.state, stability: row.stability, difficulty: row.difficulty, dueAt: row.due_at, reps: row.reps, lapses: row.lapses, lastReviewAt: row.last_review_at, learningSteps: row.learning_steps }
    : null;
