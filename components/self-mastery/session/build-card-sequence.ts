// Pure helpers for turning a SessionPlan into the linear card sequence the
// overlay walks through, and for deciding when a self-explanation
// interstitial falls. Split out from the overlay component so the ordering
// logic (warm-up -> due -> new -> closer LAST; the interstitial's re-rolled
// gap) is unit-testable without rendering anything.
import type { SessionCard, SessionPlan } from "@/lib/self-mastery/session/types";

/** Cards of one idea are kept this many other cards apart: one's answer, still in mind, gives the next away. */
export const SIBLING_GAP = 3;

/**
 * Puts at least SIBLING_GAP other cards between two cards of one idea, as far as the session has cards to put there. The warm-up cards stay first and the
 * closer stays last; otherwise a card moves only when it has to. No card is ever left out: when there is nothing to put between (a session of few ideas),
 * the card of the idea seen longest ago comes next.
 */
export function spaceSiblings(first: SessionCard[], middle: SessionCard[], last: SessionCard | null): SessionCard[] {
  const out = [...first];
  const left = [...middle];
  const gapTo = (lesson: string) => {
    for (let back = 1; back <= out.length; back++) if (out[out.length - back]!.lessonId === lesson) return back - 1;
    return Number.POSITIVE_INFINITY;
  };
  while (left.length > 0) {
    // the closer comes after what is left: its idea's other cards should be out of the way before the last few places
    const nearEnd = last !== null && left.length <= SIBLING_GAP;
    const fits = left.filter((c) => gapTo(c.lessonId) >= SIBLING_GAP);
    const clear = fits.filter((c) => !(nearEnd && c.lessonId === last.lessonId));
    const toCome = (lesson: string) => left.filter((c) => c.lessonId === lesson).length + (last?.lessonId === lesson ? 1 : 0);
    const places = left.length + (last ? 1 : 0);
    // an idea with so many cards still to come that they only fit if one goes now
    const pressing = fits.find((c) => (toCome(c.lessonId) - 1) * (SIBLING_GAP + 1) + 1 >= places);
    const next = pressing ?? clear[0] ?? fits[0] ?? left.reduce((best, c) => (gapTo(c.lessonId) > gapTo(best.lessonId) ? c : best));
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
