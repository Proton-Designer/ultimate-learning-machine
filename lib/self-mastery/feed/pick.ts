// Which ideas a visit of the swipe feed holds, and in what order. Pure.
import { coreFirst, type Tier } from "@/lib/self-mastery/ranking/rules";
import { foundationsFirst } from "@/lib/self-mastery/foundations/rules";

export interface Candidate {
  id: string;
  tier: Tier;
  /** When a card of this idea was last answered; null: none ever was. Swipes are not stored, so this is all that is known. */
  answeredAt: string | null;
}

/** The ideas with no answered card first, then the others, the longest unanswered first. In both: core before the rest before nice to know, and an idea
 * after the ideas it builds on (among those of its own half). Swipes are not stored: when a group of never-answered ideas can't all fit, each visit starts
 * at another place in it (`random`), so it is not the same ones every time. `candidates` come in the order of their books' lists. */
export function pickIdeas(candidates: readonly Candidate[], needs: ReadonlyMap<string, readonly string[]>, max: number, random: () => number): string[] {
  const never = coreFirst([...candidates.filter((c) => c.answeredAt === null)], (c) => c.tier);
  const turned: Candidate[] = [];
  for (let from = 0; from < never.length; ) {
    let to = from;
    while (to < never.length && never[to]!.tier === never[from]!.tier) to++;
    const group = never.slice(from, to);
    const start = turned.length < max && group.length > max - turned.length ? Math.floor(random() * group.length) % group.length : 0;
    turned.push(...group.slice(start), ...group.slice(0, start));
    from = to;
  }
  const waiting = candidates.filter((c) => c.answeredAt !== null).sort((a, b) => Date.parse(a.answeredAt!) - Date.parse(b.answeredAt!));
  const inOrder = (list: Candidate[]) => foundationsFirst(list, (c) => c.id, needs);
  return [...inOrder(turned), ...inOrder(coreFirst(waiting, (c) => c.tier))].slice(0, max).map((c) => c.id);
}
