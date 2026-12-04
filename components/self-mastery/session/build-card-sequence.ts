// Pure helpers for turning a SessionPlan into the linear card sequence the
// overlay walks through, and for deciding when a self-explanation
// interstitial falls. Split out from the overlay component so the ordering
// logic (warm-up -> due -> new -> closer LAST; the interstitial's re-rolled
// gap) is unit-testable without rendering anything.
import type { SessionCard, SessionPlan } from "@/lib/self-mastery/session/types";

/** Cards of one idea are kept this many other cards apart: one's answer, still in mind, gives the next away. */
export const SIBLING_GAP = 3;

/** The search for an order gives up after this many tries; a session is small, so it is only reached when no such order exists. */
const SEARCH_STEPS = 20_000;

/** How many cards stand between the end of `done` and the last card of this idea in it. */
function between(done: SessionCard[], lesson: string): number {
  for (let back = 1; back <= done.length; back++) if (done[done.length - back]!.lessonId === lesson) return back - 1;
  return Number.POSITIVE_INFINITY;
}

/** An order with every two cards of an idea SIBLING_GAP apart, closest to the order given, or null when none is found. */
function apartOrder(first: SessionCard[], middle: SessionCard[], last: SessionCard | null): SessionCard[] | null {
  const out = [...first];
  const left = [...middle];
  let steps = 0;
  /** Can the cards still to come fit at all? Each idea needs its first free place and then one in every SIBLING_GAP + 1. */
  const canFit = () => {
    const places = left.length + (last ? 1 : 0);
    const toCome = new Map<string, number>();
    for (const c of last ? [...left, last] : left) toCome.set(c.lessonId, (toCome.get(c.lessonId) ?? 0) + 1);
    return [...toCome].every(([lesson, n]) => Math.max(0, SIBLING_GAP - between(out, lesson)) + (n - 1) * (SIBLING_GAP + 1) + 1 <= places);
  };
  const place = (): boolean => {
    if (left.length === 0) return !last || between(out, last.lessonId) >= SIBLING_GAP;
    const tried = new Set<string>(); // an idea's cards are alike here: only its next one is tried
    for (let i = 0; i < left.length; i++) {
      const card = left[i]!;
      if (tried.has(card.lessonId) || between(out, card.lessonId) < SIBLING_GAP) continue;
      tried.add(card.lessonId);
      if (++steps > SEARCH_STEPS) return false;
      out.push(card);
      left.splice(i, 1);
      if (canFit() && place()) return true;
      out.pop();
      left.splice(i, 0, card);
    }
    return false;
  };
  if (!place()) return null;
  if (last) out.push(last);
  return out;
}

/**
 * Puts at least SIBLING_GAP other cards between two cards of one idea whenever the session's cards allow it. The warm-up cards stay first and the closer
 * stays last; otherwise a card moves only when it has to. No card is ever left out: when no such order exists (a session of few ideas), each next card is
 * of the idea seen longest ago.
 */
export function spaceSiblings(first: SessionCard[], middle: SessionCard[], last: SessionCard | null): SessionCard[] {
  const apart = apartOrder(first, middle, last);
  if (apart) return apart;
  const out = [...first];
  const left = [...middle];
  while (left.length > 0) {
    const toCome = (lesson: string) => left.filter((c) => c.lessonId === lesson).length + (last?.lessonId === lesson ? 1 : 0);
    // the farthest from its last card; among equals the idea with the most still to come
    const next = left.reduce((best, c) => {
      const gain = Math.min(between(out, c.lessonId), SIBLING_GAP) - Math.min(between(out, best.lessonId), SIBLING_GAP);
      return gain > 0 || (gain === 0 && toCome(c.lessonId) > toCome(best.lessonId)) ? c : best;
    });
    out.push(next);
    left.splice(left.indexOf(next), 1);
  }
  if (last) out.push(last);
  return out;
}

/** warm-up -> due (interleaved) -> new -> closer, closer always last regardless of its original reason; two cards of one idea kept apart. */
export function buildCardSequence(plan: SessionPlan): SessionCard[] {
  return spaceSiblings(plan.warmUp, [...plan.due, ...plan.fresh], plan.closer);
}

/**
 * A self-explanation interstitial falls every 4-6 cards (session-screen-spec.md
 * §1.4: "re-roll the gap each time"). `random` is injectable so this is
 * deterministic in tests; defaults to Math.random for real use.
 */
export function rollNextInterstitialGap(random: () => number = Math.random): number {
  return 4 + Math.floor(random() * 3); // 4, 5, or 6
}
