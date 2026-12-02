"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Sprout } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { promoteLesson } from "@/app/(app)/personal/promotion-actions";
import { hasAction, type PromotionOfLesson } from "@/lib/promotions/types";

const TEXTAREA_CLASS =
  "w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

/**
 * "Try this" on one lesson: turns the lesson's proposed action into something the person will actually do for a few days, then check in on.
 *
 *   no proposed action  -> renders nothing (there is nothing to try, and a button that cannot work is a broken promise);
 *   already trying it   -> shows what they chose and the day the check-in is due, with no form (a second run of the same lesson is refused);
 *   otherwise           -> a button that opens a small form, filled with the book's wording to change into their own.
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
  const [acceptedText, setAcceptedText] = useState(actionTemplate ?? "");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const sentFor = useRef<string | null>(null);

  if (!hasAction(actionTemplate)) return null;

  function handleOpenChange(next: boolean) {
    if (isPending) return;
    setOpen(next);
    if (!next) setError(null); // what was typed stays: opening it again shows it
  }

  function handleSubmit() {
    setError(null);
    const forLesson = lessonId;
    sentFor.current = forLesson;
    startTransition(async () => {
      let result;
      try {
        result = await promoteLesson({ lessonId: forLesson, acceptedText });
      } catch {
        if (sentFor.current !== forLesson) return;
        setError("That didn't go through. What you wrote is still here: try again.");
        return;
      }
      if (sentFor.current !== forLesson) return;
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setOpen(false);
      router.refresh();
    });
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
        <Button type="button" variant="outline" size="sm" className="gap-1.5" data-testid="promote-lesson-trigger">
          <Sprout className="size-4" aria-hidden />
          Try this for a few days
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Try this for a few days</DialogTitle>
          <DialogDescription>From &ldquo;{lessonTitle}&rdquo;. In a few days we&rsquo;ll ask you whether it worked.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor={`promotion-text-${lessonId}`}>What you&rsquo;ll actually do</Label>
          <textarea
            id={`promotion-text-${lessonId}`}
            value={acceptedText}
            onChange={(e) => setAcceptedText(e.target.value)}
            rows={4}
            className={TEXTAREA_CLASS}
            disabled={isPending}
          />
          <p className="text-xs text-muted-foreground">The book&rsquo;s wording is filled in. Change it to yours: you&rsquo;re the one doing it.</p>
        </div>
        {error && (
          <p className="text-sm text-destructive" role="alert" data-testid="promote-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => handleOpenChange(false)} disabled={isPending}>
            Not now
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={isPending || acceptedText.trim().length === 0} data-testid="promote-submit">
            {isPending ? "Saving…" : "Start trying it"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
