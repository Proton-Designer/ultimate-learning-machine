"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { UNAVAILABLE_BODY, UNAVAILABLE_DIGEST, UNAVAILABLE_TITLE } from "@/lib/supabase/availability";

/**
 * NAV-01c: the calm "this didn't load" card shared by app/(app)/error.tsx (whole page) and
 * InlineErrorBoundary (one module). It never shows the message or a stack: those can carry
 * internals. The error goes to the console (and Next's digest, a short opaque id, is shown as a
 * reference so a report can be matched to the server log).
 * One error is told apart: "ULM can't be reached right now" (digest UNAVAILABLE_DIGEST, thrown when the auth service or database cannot
 * be reached). It says so, blames nothing, and offers only Try again (the library would fail the same way).
 */
export function ErrorState({
  error,
  retry,
  title: titleProp = "Something went wrong",
  body: bodyProp = "This didn't load. Your data is safe. Try again, or go to your library.",
  showHomeLink: showHomeLinkProp = true,
  className,
}: {
  error: Error & { digest?: string };
  retry: () => void;
  title?: string;
  body?: string;
  showHomeLink?: boolean;
  className?: string;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const unavailable = error.digest === UNAVAILABLE_DIGEST;
  const title = unavailable ? UNAVAILABLE_TITLE : titleProp;
  const body = unavailable ? UNAVAILABLE_BODY : bodyProp;
  const showHomeLink = unavailable ? false : showHomeLinkProp;

  return (
    <div role="alert" data-testid="error-state" className={cn("flex flex-col gap-3 rounded-2xl border border-border/40 bg-card p-4", className)}>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{body}</p>
        {error.digest && !unavailable ? <p className="font-mono text-xs text-muted-foreground">Reference: {error.digest}</p> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={() => retry()}>
          Try again
        </Button>
        {showHomeLink ? (
          <Button asChild size="sm" variant="outline">
            <Link href="/library">Go to your library</Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
