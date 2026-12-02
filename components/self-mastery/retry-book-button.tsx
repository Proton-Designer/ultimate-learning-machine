"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RotateCw } from "lucide-react";
import { runSave } from "@/lib/client/run-save";
import { SignInLink } from "@/components/ui/save-problem";
import { retryBookIngestion } from "@/app/(app)/personal/self-mastery-actions";
import { isRetryableBookError } from "@/lib/self-mastery/ingestion/failure-messages";
import { Button } from "@/components/ui/button";

/**
 * "Try again" for a book that failed while it was being processed. Not offered when the failure is about the file
 * itself (scanned, password-protected, damaged, too long): running it again fails the same way, so the message already
 * on the card says what to change instead. The server refuses the same cases; this only keeps the button honest.
 */
export function RetryBookButton({ bookId, title, errorMessage }: { bookId: string; title: string; errorMessage: string | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);

  if (!isRetryableBookError(errorMessage)) return null;

  function retry() {
    setError(null);
    setSignedOut(false);
    startTransition(async () => {
      // Restarting resets the job and the book in one step and only a FAILED book can be restarted, so a repeat after "may not have been
      // saved" cannot start it twice (the second one is refused with its own message).
      const outcome = await runSave(() => retryBookIngestion(bookId), { failedMessage: "Couldn't restart this book. Please try again." });
      if (!outcome.ok) {
        setError(outcome.message);
        setSignedOut(outcome.failure === "signed_out");
      } else if (outcome.value.ok) router.refresh();
      else setError(outcome.value.message);
    });
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" variant="outline" size="sm" onClick={retry} disabled={pending} aria-label={`Try again: ${title}`} data-testid="retry-book" data-book-id={bookId}>
        <RotateCw className="size-3.5" aria-hidden />
        {pending ? "Restarting…" : "Try again"}
      </Button>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
          {signedOut ? (
            <>
              {" "}
              <SignInLink />
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
