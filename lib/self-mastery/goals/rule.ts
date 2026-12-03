import { xpOf, type Xp, type XpRows } from "../xp/rule";

// "My Desired Self" inside ULM (card F24): each book can feed one goal in the person's own words; a goal's points are those of its books. Pure.

export const GOAL_MAX = 40;

/** A goal as it is kept: one line, no outer spaces; null when there is nothing or too much. */
export function cleanGoal(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const goal = text.trim().replace(/\s+/g, " ");
  return goal.length > 0 && goal.length <= GOAL_MAX ? goal : null;
}

/** The rows points come from, each with the book it belongs to. */
export interface BookXpRows {
  recalls: readonly { cardId: string; bookId: string; at: string }[];
  remembered: readonly { lessonId: string; bookId: string; at: string }[];
  applied: readonly { lessonId: string; bookId: string; at: string }[];
  passed: readonly { bookId: string; at: string }[];
}

export interface GoalPoints {
  goal: string;
  xp: Xp;
  books: number;
}

/** Goals written the same but for capitals are one goal (the first spelling is shown). Most points first, then by name. */
export function pointsByGoal(goals: readonly { bookId: string; goal: string }[], rows: BookXpRows, timezone: string, now: Date = new Date()): GoalPoints[] {
  const groups = new Map<string, { goal: string; books: Set<string> }>();
  for (const g of [...goals].sort((a, b) => (a.bookId < b.bookId ? -1 : 1))) {
    const key = g.goal.toLowerCase();
    const group = groups.get(key) ?? { goal: g.goal, books: new Set<string>() };
    group.books.add(g.bookId);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map(({ goal, books }) => {
      const of = <T extends { bookId: string }>(list: readonly T[]) => list.filter((r) => books.has(r.bookId));
      const mine: XpRows = { recalls: of(rows.recalls), remembered: of(rows.remembered), applied: of(rows.applied), passed: of(rows.passed) };
      return { goal, xp: xpOf(mine, timezone, now), books: books.size };
    })
    .sort((a, b) => b.xp.total - a.xp.total || a.goal.localeCompare(b.goal));
}
