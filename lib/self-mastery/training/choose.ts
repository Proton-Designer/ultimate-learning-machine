// Which training cards today's session holds, and how far each practice is. Pure (no database), so the rules are easy to test.
import { MAX_CARDS, NEW_PRACTICES_A_DAY, SOLID_DAYS, type PracticeState } from "./shape";

export interface TrainingCard {
  cardId: string;
  lessonId: string;
  kind: "recall" | "scenario";
  state: "new" | "learning" | "review" | "relearning";
  dueAt: string | null;
  stability: number | null;
  lastRating: number | null;
  reps: number;
  lastReviewAt: string | null;
}

export interface Chosen {
  due: TrainingCard[];
  fresh: TrainingCard[];
}

/** FSRS "Good". */
const PASSED = 3;

function byLesson(cards: readonly TrainingCard[]): Map<string, TrainingCard[]> {
  const out = new Map<string, TrainingCard[]>();
  for (const c of cards) {
    const list = out.get(c.lessonId);
    if (list) list.push(c);
    else out.set(c.lessonId, [c]);
  }
  return out;
}

/**
 * `cards` in the track's own order; `introducedToday`: the cards answered for the first time today.
 *   1. every card that is due, the longest waiting first;
 *   2. the scenario question of a practice begun on an EARLIER day whose recall question went well (the night between is what makes it stick);
 *   3. new practices, at most NEW_PRACTICES_A_DAY a day, counted over all of the day's sittings.
 */
export function chooseTraining(cards: readonly TrainingCard[], introducedToday: ReadonlySet<string>, now: Date): Chosen {
  const due = cards
    .filter((c) => c.state !== "new" && c.dueAt !== null && Date.parse(c.dueAt) <= now.getTime())
    .sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!))
    .slice(0, MAX_CARDS);

  const followUps: TrainingCard[] = [];
  const starts: TrainingCard[] = [];
  let begunToday = 0;
  for (const own of byLesson(cards).values()) {
    const begun = own.filter((c) => c.state !== "new");
    if (begun.length > 0) {
      if (begun.every((c) => introducedToday.has(c.cardId))) {
        begunToday++;
        continue;
      }
      const recall = own.find((c) => c.kind === "recall");
      if (!recall || (recall.lastRating ?? 0) >= PASSED) followUps.push(...own.filter((c) => c.state === "new"));
      continue;
    }
    starts.push(own.find((c) => c.kind === "recall") ?? own[0]!);
  }
  const room = MAX_CARDS - due.length;
  const fresh = [...followUps, ...starts.slice(0, Math.max(0, NEW_PRACTICES_A_DAY - begunToday))].slice(0, room);
  return { due, fresh };
}

export function practiceState(own: readonly TrainingCard[]): PracticeState {
  if (own.every((c) => c.state === "new")) return "new";
  return own.every((c) => c.state === "review" && (c.stability ?? 0) >= SOLID_DAYS) ? "solid" : "learning";
}

/** The practices answered since `from`, the shakiest first: one card of each, the one least likely to hold. */
export function answeredSince(cards: readonly TrainingCard[], from: Date): TrainingCard[] {
  return [...byLesson(cards.filter((c) => c.lastReviewAt !== null && Date.parse(c.lastReviewAt) >= from.getTime())).values()]
    .map((own) => own.reduce((worst, c) => ((c.stability ?? 0) < (worst.stability ?? 0) ? c : worst)))
    .sort((a, b) => (a.stability ?? 0) - (b.stability ?? 0));
}
