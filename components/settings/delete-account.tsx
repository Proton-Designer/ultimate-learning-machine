"use client";

import { useActionState } from "react";
import { deleteMyAccount, type DeleteAccountState } from "@/app/(app)/settings/account-actions";
import { DELETE_CONFIRMATION_PHRASE } from "@/lib/account/delete-account";
import { isRedirectError, runSave, SLOW_SAVE_TIMEOUT_MS, type SaveProblem } from "@/lib/client/run-save";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { forgetRatings } from "@/lib/offline/ratings";

/**
 * The deletion call, watched: it can never leave "Deleting…" up for ever. If no answer comes it says the account may NOT have been
 * deleted (it may have been), and trying again is safe: a second try on an account that is already gone finds nobody signed in.
 * A successful deletion ends in a redirect, which passes through untouched.
 */
type State = DeleteAccountState & { problem?: SaveProblem };

async function watchedDelete(prev: State, form: FormData): Promise<State> {
  const outcome = await runSave(() => deleteMyAccount(prev, form), {
    timeoutMs: SLOW_SAVE_TIMEOUT_MS,
    passThrough: isRedirectError,
    failedMessage: "Couldn't delete the account. Try again.",
    messages: { timeout: "ULM didn't answer in time. Your account may not have been deleted yet. Reload the page to check, then try again." },
  });
  if (outcome.ok) return outcome.value;
  return { error: outcome.message, problem: { failure: outcome.failure, message: outcome.message } };
}

/**
 * Settings > Delete account. Closed by default (a native <details>, so it opens with the keyboard); inside, the person types their
 * CURRENT password and the confirmation phrase. The form carries nothing else: the server knows who is signed in. A refusal shows
 * its own message and keeps the form so the person can try again; success is a redirect to the sign-in page, never a message here.
 */
export function DeleteAccount({ userId }: { userId?: string }) {
  const [state, formAction, isPending] = useActionState<State, FormData>(async (prev, form) => {
    try {
      return await watchedDelete(prev, form);
    } catch (e) {
      // deleted: ratings waiting in this browser can never be saved now
      if (userId && isRedirectError(e)) forgetRatings(userId);
      throw e;
    }
  }, {});
  return (
    <details className="group rounded-md border border-red-600/30 p-3" data-testid="delete-account">
      <summary className="-my-1 cursor-pointer py-3 text-sm font-medium text-red-700">Delete my account…</summary>
      <form action={formAction} className="mt-3 flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          This permanently deletes your account, your books, lessons, cards and review history, and the files you uploaded. Ratings from offline practice that aren&apos;t saved yet are lost too. It can&apos;t be undone.
        </p>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">Current password</span>
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            className="rounded-md border border-foreground/20 bg-transparent px-3 py-2 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">
            Type <span className="font-mono">{DELETE_CONFIRMATION_PHRASE}</span> to confirm
          </span>
          <input
            name="confirmation"
            type="text"
            autoComplete="off"
            required
            className="rounded-md border border-foreground/20 bg-transparent px-3 py-2 text-sm"
          />
        </label>
        {state.problem ? (
          <SaveProblemNotice problem={state.problem} className="text-sm text-red-600" />
        ) : state.error ? (
          <p role="alert" className="text-sm text-red-600">
            {state.error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={isPending}
          className="self-start rounded-md bg-red-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          {isPending ? "Deleting…" : "Delete my account permanently"}
        </button>
      </form>
    </details>
  );
}
