"use client";

import { useState } from "react";
import Link from "next/link";
import { BookOpen } from "lucide-react";
import { IconChip } from "@/components/ui/icon-chip";
import { RetrievalSessionOverlay } from "./retrieval-session-overlay";

/**
 * Home's entry point (D-003): "12 cards due, ~7 min." Server-fetched via
 * getDueSummary and passed in as a plain prop -- this component itself
 * never calls start_session, so a user glancing at Home without tapping in
 * never creates a study_sessions row for it. Tapping in opens the same
 * overlay whether there's a real queue or the user is already caught up
 * (the "no cards due today" success state lives inside the overlay, not
 * here, so this card's own copy never has to guess which one it is).
 */
export function SessionEntryCard({
  dueSummary,
}: {
  dueSummary: {
    dueCount: number;
    newCount: number;
    sessionDueCount: number;
    sessionNewCount: number;
    newAllowanceSpent: boolean;
    estimatedMinutes: number;
    hasBooks: boolean;
  } | null;
}) {
  const [open, setOpen] = useState(false);

  if (!dueSummary) return null;

  // A genuinely empty library (never added a book) shows NOTHING on Home: the "Add a book to get started"
  // banner was removed. Library stays reachable from the nav; this is
  // deliberately separate from "No cards due today" below, which is for an EXISTING book with nothing
  // currently due. (Zero books is also never a failure signal: new accounts get no seeded deck.)
  if (!dueSummary.hasBooks) return null;

  // Three genuinely different states, not two -- "due" (real review debt),
  // "new cards to start" (a fresh/seeded deck nobody's touched yet, dueCount=0
  // for an honest reason, not because there's nothing to do), and actually
  // caught up. Collapsing the second into "No cards due today" reads as broken
  // on day one.
  //
  // The counts shown are what the session will TAKE (sessionDueCount /
  // sessionNewCount), not the library's: after one book there are 222 new
  // cards, but a session holds only user_settings.daily_new_limit of them, so
  // "222 cards ready, ~8 min" was false twice over. The rest is a quiet
  // "more waiting" note. The new-card cap is per DAY (cards already started
  // today come off it), so "today" is honest here: new-only reads "5 new cards
  // today", and once the allowance is spent with nothing due it says "Cards done
  // for today" instead of the caught-up "No cards due today".
  const { sessionDueCount: due, sessionNewCount: fresh } = dueSummary;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const min = `~${dueSummary.estimatedMinutes}\u00a0min`;
  const label =
    due > 0 && fresh > 0
      ? `${due} due + ${fresh} new, ${min}`
      : due > 0
        ? `${plural(due, "card")} due, ${min}`
        : fresh > 0
          ? `${plural(fresh, "new card")} today, ${min}`
          : dueSummary.newAllowanceSpent
            ? "Cards done for today"
            : "No cards due today";
  const waiting = dueSummary.dueCount - due + (dueSummary.newCount - fresh);
  const hasSession = due > 0 || fresh > 0;
  // Nothing for a session to take. Offering a button here only opened "No cards due today", so there is none. When the only thing waiting is
  // new cards over the person's daily limit, the card says so and points at the setting (the limit itself is never raised from here).
  const overLimit = !hasSession ? dueSummary.newCount : 0;

  const body = (
    <>
      <IconChip icon={BookOpen} accent="success" />
      <div className="flex-1">
        <div className="text-sm font-medium">{label}</div>
        {waiting > 0 ? <div className="text-xs text-muted-foreground">{`${waiting} ${dueSummary.newAllowanceSpent && due === 0 ? "new waiting" : "more waiting"}`}</div> : null}
        {overLimit > 0 ? (
          <p data-testid="new-cards-over-limit" className="mt-1.5 text-xs text-muted-foreground">
            {overLimit === 1 ? "1 new card is waiting" : `${overLimit} new cards are waiting`}, but you have reached your limit for today. To study more, raise{" "}
            <Link href="/settings" className="underline underline-offset-4">
              New cards per day
            </Link>{" "}
            in Settings.
          </p>
        ) : null}
      </div>
    </>
  );

  // Both states keep the overlay at the SAME place in the tree (second child): grading the last card refreshes the counts so the card flips to
  // "no session" while the overlay is still open on its end screen, and the overlay must not be unmounted by that.
  if (!hasSession) {
    return (
      <>
        <div className="flex w-full items-center gap-3 rounded-2xl border border-border/40 bg-card p-4 text-left">{body}</div>
        <RetrievalSessionOverlay open={open} onClose={() => setOpen(false)} />
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 rounded-3xl bg-accent p-5 text-left text-accent-foreground transition-colors hover:bg-accent/80"
      >
        {body}
        {/* A styled span, not a nested <button> -- the whole card above is
            already the single tap target (same discipline TaskRowList's
            own RemoveButton comment documents: a button inside a button is
            invalid HTML and the two clicks fight over the same target). */}
        <span
          aria-hidden
          className="rounded-full bg-primary px-4 py-1.5 text-sm font-semibold text-primary-foreground"
        >
          Start
        </span>
      </button>
      <RetrievalSessionOverlay open={open} onClose={() => setOpen(false)} />
    </>
  );
}
