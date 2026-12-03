import type { Concept, ConceptSource } from "@/lib/self-mastery/concepts/build-concepts";
import { STEPS, type LessonProgress, type Step, type StepKey } from "./steps";

export interface ConceptProgress {
  step: Step;
  /** The lesson the step comes from: the one furthest along (the first listed among equals). */
  source: ConceptSource;
  lesson: LessonProgress;
}

/** An idea shared by books stands as far as its best lesson. */
export function conceptProgress(concept: Concept, byLesson: ReadonlyMap<string, LessonProgress>): ConceptProgress | null {
  let best: ConceptProgress | null = null;
  for (const source of concept.sources) {
    const lesson = byLesson.get(source.lessonId);
    if (lesson && (!best || lesson.step > best.step)) best = { step: lesson.step, source, lesson };
  }
  return best;
}

export function stepCounts(concepts: readonly Concept[], byLesson: ReadonlyMap<string, LessonProgress>): number[] {
  const counts = STEPS.map(() => 0);
  for (const c of concepts) {
    const p = conceptProgress(c, byLesson);
    if (p) counts[p.step]! += 1;
  }
  return counts;
}

/** The step asked for in the address (?step=recalled), or null for all. */
export function parseStepKey(value: unknown): StepKey | null {
  return STEPS.some((s) => s.key === value) ? (value as StepKey) : null;
}
