"use client";

import { signOut } from "@/app/(app)/actions";
import { removePushSubscription } from "@/app/(app)/settings/notification-actions";
import { forgetDeviceOnSignOut } from "@/lib/pwa/push-subscribe";

/**
 * The header's email and "Sign out". Signing out first lets this browser forget the person's notifications (the next person on it can then
 * turn theirs on, and the first gets nothing more here), then ends the session. If forgetting fails or takes too long, signing out still happens.
 */
export function SignOutForm({ email }: { email: string | null }) {
  async function action() {
    await forgetDeviceOnSignOut(removePushSubscription);
    await signOut();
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
