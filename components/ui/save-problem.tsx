"use client";

import { signInHref, type SaveProblem } from "@/lib/client/run-save";
import { cn } from "@/lib/utils";

/** The "Sign in" link for a person who was signed out mid-task: it brings them back to the page they were on. */
export function SignInLink() {
  const here = typeof window === "undefined" ? "/" : `${window.location.pathname}${window.location.search}`;
  return (
    <a href={signInHref(here)} className="underline underline-offset-4">
      Sign in
    </a>
  );
}

/**
 * The words for a save that did not work (see lib/client/run-save.ts), shown in place. For a person who was signed out (in another tab,
 * say) it adds a Sign in link that brings them back to this page; for every other kind it is just the message.
 */
export function SaveProblemNotice({ problem, className }: { problem: SaveProblem; className?: string }) {
  return (
    <span role="alert" data-failure={problem.failure} className={cn("text-xs text-destructive", className)}>
      {problem.message}
      {problem.failure === "signed_out" ? (
        <>
          {" "}
          <SignInLink />
        </>
      ) : null}
    </span>
  );
}
