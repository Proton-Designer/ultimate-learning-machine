"use client";

import { useEffect, useRef, useState } from "react";
import { signOut } from "@/app/(app)/actions";
import { removePushSubscription } from "@/app/(app)/settings/notification-actions";
import { forgetDeviceOnSignOut } from "@/lib/pwa/push-subscribe";
import { removePack } from "@/lib/offline/browser";
import { forgetRatings, waitingRatings } from "@/lib/offline/ratings";
import { isRedirectError, runSave } from "@/lib/client/run-save";
import { createClient } from "@/lib/supabase/client";

export const losesRatings = (n: number) => `${n} ${n === 1 ? "rating" : "ratings"} from offline practice ${n === 1 ? "isn't" : "aren't"} saved yet. Signing out loses ${n === 1 ? "it" : "them"}.`;

/**
 * The header's email and "Sign out". Signing out first lets this browser forget the person's notifications (the next person on it can then
 * turn theirs on, and the first gets nothing more here), then ends the session. If forgetting fails or takes too long, signing out still happens.
 * If the server cannot be reached (or does not answer), the session in THIS browser is dropped locally and the person lands on the sign-in
 * page: signing out must always work. (The server-side session then ends when its token expires.)
 * While ratings from practice without internet wait to be saved, the first press only says that signing out loses them.
 */
export function SignOutForm({ email, userId = null }: { email: string | null; userId?: string | null }) {
  /** How many ratings the person was told they would lose; null: not asking. */
  const [asking, setAsking] = useState<number | null>(null);
  const agreed = useRef(false);
  // A successful sign-out navigates away and removes this form; only a form still on the page may fall back.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function action() {
    const waiting = userId ? waitingRatings(userId).length : 0;
    if (waiting > 0 && !agreed.current) return setAsking(waiting);
    setAsking(null);
    if (userId) forgetRatings(userId);
    await removePack();
    await forgetDeviceOnSignOut(removePushSubscription);
    const outcome = await runSave(() => signOut(), { timeoutMs: 10_000, passThrough: isRedirectError });
    if (outcome.ok || !mounted.current) return;
    try {
      await createClient().auth.signOut({ scope: "local" });
    } catch {
      // the cookies are cleared below by the page the person lands on only if this worked; the redirect happens regardless
    }
    // A full page load on purpose: the session was just dropped in this browser and nothing cached may be reused.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/login";
  }
  return (
    <form action={action} className="relative flex items-center gap-3 text-sm">
      {email ? <span className="hidden max-w-[16rem] truncate text-muted-foreground sm:inline">{email}</span> : null}
      <button type="submit" className="min-h-11 rounded-full border border-border px-4 font-medium hover:bg-accent hover:text-accent-foreground">
        Sign out
      </button>
      {asking !== null ? (
        <div role="alert" className="absolute right-0 top-full z-50 mt-2 flex w-72 max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-md border border-border bg-background p-3 shadow-lg">
          <p>{losesRatings(asking)}</p>
          <button type="submit" onClick={() => (agreed.current = true)} className="min-h-11 rounded-md border border-border px-3">
            Sign out anyway
          </button>
          <button type="button" onClick={() => setAsking(null)} className="min-h-11 rounded-md px-3 underline underline-offset-4">
            Stay signed in
          </button>
        </div>
      ) : null}
    </form>
  );
}
