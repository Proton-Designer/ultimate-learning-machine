"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sprout } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { promoteLesson } from "@/app/(app)/personal/promotion-actions";
import { runSave } from "@/lib/client/run-save";
import { SignInLink } from "@/components/ui/save-problem";
import { actionOver, cueOver, fromBookAction, planSentence } from "@/lib/promotions/plan";
import { hasAction, type PromotionOfLesson } from "@/lib/promotions/types";

const tooLong = (by: number) => `${by} ${by === 1 ? "character" : "characters"} too long.`;

const TEXTAREA_CLASS =
  "w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

/**
 * "Try this" on one lesson: turns the lesson's proposed action into something the person will actually do for a few days, then check in on.
 *
 *   no proposed action  -> renders nothing (there is nothing to try, and a button that cannot work is a broken promise);
 *   already trying it   -> shows what they chose and the day the check-in is due, with no form (a second run of the same lesson is refused);
 *   otherwise           -> a button that opens a small form: "If ... happens" and "I'll ...", filled from the book's wording as far as it goes, to change into
 *                          their own. The two are saved as one sentence.
 *
 * A failed save keeps what was typed and says so in the form. The state lives in this one lesson's own component, so an answer that
 * arrives late can only ever update the lesson it was sent for.
 */
export function PromoteLessonSheet({
  lessonId,
  lessonTitle,
  actionTemplate,
  existingPromotion,
}: {
  lessonId: string;
  lessonTitle: string;
  actionTemplate: string | null;
  existingPromotion: PromotionOfLesson | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [parts, setParts] = useState(() => fromBookAction(actionTemplate ?? ""));
  const [error, setError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  // Which lesson a save is running for. Saving belongs to ONE lesson: another lesson given to this component is not 'saving'.
  const [savingFor, setSavingFor] = useState<string | null>(null);
  const isPending = savingFor === lessonId;
  // The lesson on screen RIGHT NOW. If this component is given another lesson while a save is running, the reply of the first save is for a
  // lesson that is no longer shown: it must not touch what is shown now (the page is still refreshed, because the data did change).
  const shownLesson = useRef(lessonId);
  useEffect(() => {
    shownLesson.current = lessonId;
  }, [lessonId]);
  // Given another lesson: start from that lesson's own wording, with the form closed and no message left over.
  const [formLesson, setFormLesson] = useState(lessonId);
  if (formLesson !== lessonId) {
    setFormLesson(lessonId);
    setParts(fromBookAction(actionTemplate ?? ""));
    setError(null);
    setOpen(false);
  }

  if (!hasAction(actionTemplate)) return null;

  // a longer text is never cut behind the person's back: it has to be shortened first (the server asks the same question)
  const overCue = cueOver(parts.cue);
  const overAction = actionOver(parts.action);
  const fits = overCue === 0 && overAction === 0;
  const plan = fits ? planSentence(parts.cue, parts.action) : "";
  const ready = plan !== "";

  function handleOpenChange(next: boolean) {
    if (isPending) return;
    setOpen(next);
    if (!next) setError(null); // what was typed stays: opening it again shows it
  }

  async function handleSubmit() {
    setError(null);
    setSignedOut(false);
    const forLesson = lessonId;
    setSavingFor(forLesson);
    try {
      // A lesson already being tried is refused ("You're already trying this lesson"), so a second try after "may not have been saved" cannot start it twice.
      const outcome = await runSave(() => promoteLesson({ lessonId: forLesson, cue: parts.cue, action: parts.action }), {
        failedMessage: "That didn't go through. What you wrote is still here: try again.",
      });
      if (!outcome.ok) {
        if (shownLesson.current === forLesson) {
          setError(outcome.message);
          setSignedOut(outcome.failure === "signed_out");
        }
        return;
      }
      const result = outcome.value;
      if (result.ok) router.refresh(); // the data changed, whichever lesson is on screen now
      if (shownLesson.current !== forLesson) return;
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setOpen(false);
    } finally {
      setSavingFor((current) => (current === forLesson ? null : current));
    }
  }

  if (existingPromotion) {
    return (
      <div className="rounded-md border border-border bg-muted/30 px-3 py-2" data-testid="promotion-active">
        <p className="text-xs font-medium text-muted-foreground">You&rsquo;re trying this</p>
        <p className="mt-1 text-sm">{existingPromotion.acceptedText}</p>
        <p className="mt-1 text-xs text-muted-foreground">Check in on {existingPromotion.dueLabel}</p>
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="gap-1.5 max-sm:min-h-11" data-testid="promote-lesson-trigger">
          <Sprout className="size-4" aria-hidden />
          Try this for a few days
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Try this for a few days</DialogTitle>
          <DialogDescription>From &ldquo;{lessonTitle}&rdquo;. In a few days we&rsquo;ll ask you whether it worked.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor={`promotion-cue-${lessonId}`}>If this happens</Label>
          <textarea
            id={`promotion-cue-${lessonId}`}
            value={parts.cue}
            onChange={(e) => setParts((p) => ({ ...p, cue: e.target.value }))}
            rows={2}
            placeholder="a meeting ends"
            className={TEXTAREA_CLASS}
            disabled={isPending}
            aria-invalid={overCue > 0}
          />
          {overCue > 0 ? <p className="text-xs text-destructive">{tooLong(overCue)}</p> : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`promotion-action-${lessonId}`}>I&rsquo;ll</Label>
          <textarea
            id={`promotion-action-${lessonId}`}
            value={parts.action}
            onChange={(e) => setParts((p) => ({ ...p, action: e.target.value }))}
            rows={3}
            placeholder="write down the next step"
            className={TEXTAREA_CLASS}
            disabled={isPending}
            aria-invalid={overAction > 0}
          />
          {overAction > 0 ? <p className="text-xs text-destructive">{tooLong(overAction)}</p> : null}
          <p className="text-xs text-muted-foreground">The book&rsquo;s wording is filled in as far as it goes. Change both to yours: you&rsquo;re the one doing it.</p>
        </div>
        <p className="text-sm" data-testid="promote-plan">
          {plan ? <>Your plan: {plan}</> : <span className="text-muted-foreground">{fits ? "Write both parts to see your plan." : "Shorten what is too long to see your plan."}</span>}
        </p>
        {error && (
          <p className="text-sm text-destructive" role="alert" data-testid="promote-error">
            {error}
            {signedOut ? (
              <>
                {" "}
                <SignInLink />
              </>
            ) : null}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" className="max-sm:min-h-11" onClick={() => handleOpenChange(false)} disabled={isPending}>
            Not now
          </Button>
          <Button type="button" className="max-sm:min-h-11" onClick={() => void handleSubmit()} disabled={isPending || !ready} data-testid="promote-submit">
            {isPending ? "Saving…" : "Start trying it"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
