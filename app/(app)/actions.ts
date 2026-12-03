"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAuthedUser } from "@/lib/supabase/auth";
import { endSession } from "@/lib/auth/end-session";
import { AUTH_MESSAGES } from "@/lib/auth/messages";
import { formString, newPasswordSchema } from "@/lib/auth/validation";
import { HOME_PATH, LOGIN_PATH } from "@/lib/auth/route-access";
import type { AuthFormState } from "@/lib/auth/form-state";
import { endAllConnectionsSafely } from "@/lib/mcp/connections";

/** Where the person is sent when their password was changed but something after it failed: Settings, with a plain warning for each part that did. */
function partlyDonePath(appsEnded: boolean, othersSignedOut: boolean): string {
  const failed = [appsEnded ? "" : "connections=failed", othersSignedOut ? "" : "sessions=failed"].filter(Boolean).join("&");
  return `/settings?${failed}#connected-apps`;
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await endSession(supabase.auth);
  // The next person on this device must not see this session's cached pages.
  revalidatePath("/", "layout");
  redirect(LOGIN_PATH);
}

/**
 * Sets a new password for the signed-in person (the emailed link signed them in), then ends their other sessions AND every AI app connected to
 * their account (a connected app is a separate sign-in that "other sessions" does not reach). If either does not work, the password is still
 * changed, and the person is taken to Settings where it says plainly what was NOT ended: it never reports success for it.
 */
export async function updatePassword(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const user = await getAuthedUser();
  if (!user) redirect(LOGIN_PATH);

  const password = newPasswordSchema.safeParse(formString(formData, "password"));
  if (!password.success) return { error: password.error.issues[0]?.message ?? AUTH_MESSAGES.resetFailed };
  if (formString(formData, "password") !== formString(formData, "confirmPassword")) {
    return { error: AUTH_MESSAGES.passwordMismatch };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: password.data });
  if (error) return { error: AUTH_MESSAGES.resetFailed };

  let othersOut = false;
  try {
    othersOut = !(await supabase.auth.signOut({ scope: "others" })).error;
  } catch {
    // stays false: other devices may still be signed in
  }
  const apps = await endAllConnectionsSafely(supabase, user.id).catch(() => ({ ok: false }));
  revalidatePath("/", "layout");
  redirect(apps.ok && othersOut ? HOME_PATH : partlyDonePath(apps.ok, othersOut));
}
