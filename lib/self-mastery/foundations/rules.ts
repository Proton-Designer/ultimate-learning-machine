// Prerequisite order (card F20): the reading of the AI's answer, the rule for circles and the order. Pure.
import { z } from "zod";

/** The most ideas of a book one request looks at. */
export const MAX_IDEAS = 100;
/** The most links kept for one idea: the first ones the answer lists. */
export const MAX_NEEDS = 5;

export interface Link {
  /** Numbers in the list that was sent: idea `n` builds on idea `needs`. */
  n: number;
  needs: number;
}

const Answer = z.object({ ideas: z.array(z.object({ n: z.number(), builds_on: z.array(z.number()) })) });

/**
 * The AI's answer for `asked` ideas, or null when it is not whole: every number from 1 to `asked` exactly once, each with a list (it may be empty).
 * In a list, the idea itself, numbers that were not sent and repeats are ignored, and the first MAX_NEEDS of the rest are taken.
 * CIRCLES: the ideas are taken in the order sent and their links in the answer's order; a link that would close a circle with the links already kept is left
 * out. `dropped` counts those.
 */
export function readLinks(content: string, asked: number): { links: Link[]; dropped: number } | null {
  const text = content.trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = Answer.safeParse(json);
  if (!parsed.success || parsed.data.ideas.length !== asked) return null;
  const said = new Map<number, number[]>();
  const known = (n: number) => Number.isInteger(n) && n >= 1 && n <= asked;
  for (const { n, builds_on } of parsed.data.ideas) {
    if (!known(n) || said.has(n)) return null;
    said.set(n, [...new Set(builds_on.filter((m) => known(m) && m !== n))].slice(0, MAX_NEEDS));
  }
  const kept = new Map<number, number[]>();
  /** Does `from` already build on `to`, directly or through others? */
  const buildsOn = (from: number, to: number, seen = new Set<number>()): boolean =>
    (kept.get(from) ?? []).some((m) => m === to || (!seen.has(m) && (seen.add(m), buildsOn(m, to, seen))));
  const links: Link[] = [];
  let dropped = 0;
  for (let n = 1; n <= asked; n++) {
    for (const needs of said.get(n)!) {
      if (buildsOn(needs, n)) {
        dropped++;
        continue;
      }
      kept.set(n, [...(kept.get(n) ?? []), needs]);
      links.push({ n, needs });
    }
  }
  return { links, dropped };
}

/**
 * The same items with every item after the ones it builds on: they are taken in the order given, and before each its not yet placed foundations (in the order
 * given), theirs first. An item that builds on nothing keeps its turn. Foundations that are not among the items are passed over; a circle cannot loop.
 */
export function foundationsFirst<T>(items: readonly T[], idOf: (item: T) => string, needs: ReadonlyMap<string, readonly string[]>): T[] {
  const at = new Map(items.map((item, i) => [idOf(item), i]));
  const out: T[] = [];
  const done = new Set<string>();
  const place = (id: string) => {
    if (done.has(id)) return;
    done.add(id);
    const mine = (needs.get(id) ?? []).filter((m) => at.has(m)).sort((a, b) => at.get(a)! - at.get(b)!);
    for (const m of mine) place(m);
    out.push(items[at.get(id)!]!);
  };
  for (const item of items) place(idOf(item));
  return out;
}
