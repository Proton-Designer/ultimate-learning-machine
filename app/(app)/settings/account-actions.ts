"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAuthedUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { LOGIN_PATH } from "@/lib/auth/route-access";
import { formString } from "@/lib/auth/validation";
import { deleteOwnAccount } from "@/lib/account/delete-account";
import { accountServerOps } from "@/lib/account/delete-account-server";
import { verifyCurrentPassword } from "@/lib/account/verify-password";

export interface DeleteAccountState {
  error?: string;
}

/**
 * Deletes the SIGNED-IN person's own account and everything in it. There is no id in the form and none in the signature: who is
 * deleted is read from the session below, once, and that id is the only one that ever reaches the server key
 * (lib/account/delete-account-server.ts). The form carries the current password and the typed confirmation, nothing else.
 *
 * Success is a redirect to the sign-in page (this device is signed out first); a failure returns a message and the person can try
 * again. The refusal for a signed-out caller comes first and is a redirect, like every other private action.
 */
export async function deleteMyAccount(_prev: DeleteAccountState, form: FormData): Promise<DeleteAccountState> {
  const user = await getAuthedUser();
  if (!user) redirect(LOGIN_PATH);

  const supabase = await createClient();
  const result = await deleteOwnAccount(
    { email: user.email },
    { password: formString(form, "password"), confirmation: formString(form, "confirmation") },
    {
      verifyPassword: (email, password) => verifyCurrentPassword(email, password, user.id),
      endOtherSessions: async () => {
        try {
          await supabase.auth.signOut({ scope: "others" });
        } catch {
          // the account is purged next, which ends every session anyway
        }
      },
      ops: accountServerOps(user.id),
    },
  );
  if (!result.ok) return { error: result.message };

  // This device: forget the session (the account is gone, so the call to the auth service may complain; the cookies are cleared either way)
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // nothing else to do: the next request finds no account
  }
  revalidatePath("/", "layout");
  redirect(`${LOGIN_PATH}?deleted=1`);
}
