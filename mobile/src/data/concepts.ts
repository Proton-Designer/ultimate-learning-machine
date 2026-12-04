import { fetchConceptMap, type ConceptMap } from "@/lib/self-mastery/concepts/fetch-concepts";
import { loadProgress } from "@/lib/self-mastery/skill/load";
import type { LessonProgress } from "@/lib/self-mastery/skill/steps";

import type { Client } from "./client";

// The concept map, built by the web's own code: the same grouping, order and steps. Reading only; no AI request.

export type { Concept, ConceptSource } from "@/lib/self-mastery/concepts/build-concepts";
export { conceptProgress, stepCounts } from "@/lib/self-mastery/skill/concept-steps";
export { STEPS, nextStep, type StepKey } from "@/lib/self-mastery/skill/steps";
export type { ConceptMap };

export type SkillState = { status: "ok"; byLesson: Map<string, LessonProgress> } | { status: "failed" };

export async function loadConceptMap(client: Client, userId: string, now: Date = new Date()): Promise<{ map: ConceptMap; skill: SkillState }> {
  const map = await fetchConceptMap(client, userId);
  const lessonIds = map.concepts.flatMap((c) => c.sources.map((s) => s.lessonId));
  // a failed read of the progress must not take the map down, and must not read as "nothing yet"
  const skill = await loadProgress(client, userId, lessonIds, now).then(
    (byLesson): SkillState => ({ status: "ok", byLesson }),
    (): SkillState => ({ status: "failed" }),
  );
  return { map, skill };
}
