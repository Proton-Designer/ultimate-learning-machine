"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { recordVerdict } from "@/app/(app)/personal/promotion-actions";
import { runSave } from "@/lib/client/run-save";
import { SignInLink } from "@/components/ui/save-problem";
import type { DuePromotion, Verdict } from "@/lib/promotions/types";

const TEXTAREA_CLASS =
  "w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

/**
 * The check-in for ONE thing the person is trying: did it work?
 *
 *   "I do this now"  -> final: the promotion ends and the answer is kept with the lesson;
 *   "Still testing"  -> not final: it is asked again in a few days;
 *   "Didn't stick"   -> final, and asks what didn't work first (the database requires it too).
 *
 * A final answer is saved once and can't be changed: the card says so before the person chooses, and says so again if a second tab
 * or a late click meets an answer that is already saved. A failed save keeps what was typed. The state belongs to this one card, so a
 * late answer can only update the promotion it was sent for.
 */
export function VerdictCard({ promotion }: { promotion: DuePromotion }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [showReason, setShowReason] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  // Which promotion a save is running for (saving belongs to ONE card).
  const [savingFor, setSavingFor] = useState<string | null>(null);
  const isPending = savingFor === promotion.id;
  // The promotion on screen RIGHT NOW (see PromoteLessonSheet): a reply for another promotion never touches what is shown now.
  const shownPromotion = useRef(promotion.id);
  useEffect(() => {
    shownPromotion.current = promotion.id;
  }, [promotion.id]);
  const [cardPromotion, setCardPromotion] = useState(promotion.id);
  if (cardPromotion !== promotion.id) {
    setCardPromotion(promotion.id);
    setReason("");
    setShowReason(false);
    setError(null);
  }

  async function save(verdict: Verdict) {
    setError(null);
    setSignedOut(false);
    const forPromotion = promotion.id;
    setSavingFor(forPromotion);
    try {
      // A verdict is saved once (the database refuses a second final answer), so a second try after "may not have been saved" cannot double it.
      const outcome = await runSave(() => recordVerdict({ promotionId: forPromotion, verdict, reason }), {
        failedMessage: "That didn't go through. Nothing was saved, and what you wrote is still here: try again.",
      });
      if (!outcome.ok) {
        if (shownPromotion.current === forPromotion) {
          setError(outcome.message);
          setSignedOut(outcome.failure === "signed_out");
        }
        return;
      }
      const result = outcome.value;
      if (result.ok) router.refresh(); // the data changed, whichever card is on screen now
      if (shownPromotion.current !== forPromotion) return;
      if (!result.ok) setError(result.message);
    } finally {
      setSavingFor((current) => (current === forPromotion ? null : current));
    }
  }

  function submit(verdict: Verdict) {
    if (verdict === "abandoned" && !showReason) {
      setShowReason(true); // ask first, save second
      setError(null);
      return;
    }
    void save(verdict);
  }

  return (
    <div className="rounded-lg border border-border p-4 [overflow-wrap:anywhere]" data-testid="verdict-card">
      <p className="text-xs text-muted-foreground">
        From &ldquo;{promotion.lessonTitle}&rdquo; &middot; started {promotion.startedLabel}
      </p>
      <p className="mt-2 text-sm font-medium">{promotion.acceptedText}</p>

      {promotion.timesDeferred > 0 && (
        <p className="mt-1 text-xs text-muted-foreground" data-testid="verdict-deferred-count">
          You said &ldquo;still testing&rdquo; {promotion.timesDeferred === 1 ? "once" : `${promotion.timesDeferred} times`} before.
        </p>
      )}

      <p className="mt-3 text-sm">Did this work for you?</p>
      <p className="text-xs text-muted-foreground">&ldquo;I do this now&rdquo; and &ldquo;Didn&rsquo;t stick&rdquo; are final: they can&rsquo;t be changed afterwards.</p>

      {showReason && (
        <div className="mt-2 space-y-1.5">
          <label htmlFor={`verdict-reason-${promotion.id}`} className="text-xs font-medium">
            What didn&rsquo;t work?
          </label>
          <textarea
            id={`verdict-reason-${promotion.id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            className={TEXTAREA_CLASS}
            disabled={isPending}
            data-testid="verdict-reason"
          />
        </div>
      )}

      {error && (
        <p className="mt-2 text-sm text-destructive" role="alert" data-testid="verdict-error">
          {error}
          {signedOut ? (
            <>
              {" "}
              <SignInLink />
            </>
          ) : null}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={() => submit("adopted")} disabled={isPending} data-testid="verdict-adopted">
          I do this now
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => submit("still_testing")} disabled={isPending} data-testid="verdict-still-testing">
          Still testing
        </Button>
        <Button type="button" size="sm" variant="destructive" onClick={() => submit("abandoned")} disabled={isPending} data-testid="verdict-abandoned">
          {showReason ? "Save: it didn't stick" : "Didn't stick"}
        </Button>
      </div>
    </div>
  );
}

/** The whole check-in area: nothing at all when nothing is due (most days), so the library page stays as short as it was. */
export function CheckInList({ promotions }: { promotions: DuePromotion[] }) {
  if (promotions.length === 0) return null;
  return (
    <section className="space-y-3" aria-label="Check-ins" data-testid="verdict-due-list">
      <h2 className="text-sm font-semibold">{promotions.length === 1 ? "One thing you tried is ready for a check-in" : `${promotions.length} things you tried are ready for a check-in`}</h2>
      {promotions.map((p) => (
        <VerdictCard key={p.id} promotion={p} />
      ))}
    </section>
  );
}
