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

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await endSession(supabase.auth);
  // The next person on this device must not see this session's cached pages.
  revalidatePath("/", "layout");
  redirect(LOGIN_PATH);
}

/** Sets a new password for the signed-in person (the emailed link signed them in), then ends their other sessions. */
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

  await supabase.auth.signOut({ scope: "others" });
  revalidatePath("/", "layout");
  redirect(HOME_PATH);
}
