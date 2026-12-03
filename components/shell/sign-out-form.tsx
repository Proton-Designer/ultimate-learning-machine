"use client";

import { useEffect, useRef } from "react";
import { signOut } from "@/app/(app)/actions";
import { removePushSubscription } from "@/app/(app)/settings/notification-actions";
import { forgetDeviceOnSignOut } from "@/lib/pwa/push-subscribe";
import { removePack } from "@/lib/offline/browser";
import { isRedirectError, runSave } from "@/lib/client/run-save";
import { createClient } from "@/lib/supabase/client";

/**
 * The header's email and "Sign out". Signing out first lets this browser forget the person's notifications (the next person on it can then
 * turn theirs on, and the first gets nothing more here), then ends the session. If forgetting fails or takes too long, signing out still happens.
 * If the server cannot be reached (or does not answer), the session in THIS browser is dropped locally and the person lands on the sign-in
 * page: signing out must always work. (The server-side session then ends when its token expires.)
 */
export function SignOutForm({ email }: { email: string | null }) {
  // A successful sign-out navigates away and removes this form; only a form still on the page may fall back.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function action() {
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
    <form action={action} className="flex items-center gap-3 text-sm">
      {email ? <span className="hidden max-w-[16rem] truncate text-muted-foreground sm:inline">{email}</span> : null}
      <button type="submit" className="rounded-md px-2 py-1 underline underline-offset-4">
        Sign out
      </button>
    </form>
  );
}
