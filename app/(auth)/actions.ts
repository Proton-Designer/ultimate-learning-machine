"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/auth/safe-next";
import { AUTH_MESSAGES } from "@/lib/auth/messages";
import { emailSchema, formString, newPasswordSchema, signInPasswordSchema } from "@/lib/auth/validation";
import { HOME_PATH } from "@/lib/auth/route-access";
import type { AuthFormState } from "@/lib/auth/form-state";

/** Is this the auth server telling us to slow down? Only that case gets its own text; everything else is one message. */
function isRateLimited(error: { status?: number; code?: string }): boolean {
  return error.status === 429 || error.code === "over_request_rate_limit" || error.code === "over_email_send_rate_limit";
}

export async function signIn(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = emailSchema.safeParse(formString(formData, "email"));
  const password = signInPasswordSchema.safeParse(formString(formData, "password"));
  if (!email.success || !password.success) return { error: AUTH_MESSAGES.signInFailed };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email: email.data, password: password.data });
  if (error) return { error: isRateLimited(error) ? AUTH_MESSAGES.tooManyAttempts : AUTH_MESSAGES.signInFailed };

  // A different person may sign in on this device next: drop every cached page of the previous session.
  revalidatePath("/", "layout");
  redirect(safeNextPath(formString(formData, "next")) ?? HOME_PATH);
}

export async function signUp(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = emailSchema.safeParse(formString(formData, "email"));
  if (!email.success) return { error: "Enter a valid email address." };

  const password = newPasswordSchema.safeParse(formString(formData, "password"));
  if (!password.success) return { error: password.error.issues[0]?.message ?? AUTH_MESSAGES.signUpFailed };
  if (formString(formData, "password") !== formString(formData, "confirmPassword")) {
    return { error: AUTH_MESSAGES.passwordMismatch };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({ email: email.data, password: password.data });

  if (error) {
    if (isRateLimited(error)) return { error: AUTH_MESSAGES.tooManyAttempts };
    // "User already registered" (when email confirmation is off) must look exactly like a new account.
    if (error.code === "user_already_exists") return { message: AUTH_MESSAGES.signUpCheckEmail };
    if (error.code === "weak_password") return { error: "Choose a stronger password." };
    return { error: AUTH_MESSAGES.signUpFailed };
  }

  // With email confirmation on, there is no session until the link is opened; an existing address gets the same reply.
  if (!data.session) return { message: AUTH_MESSAGES.signUpCheckEmail };

  revalidatePath("/", "layout");
  redirect(HOME_PATH);
}

/** Always answers the same way, whether or not the email has an account (or the send failed). */
export async function requestPasswordReset(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = emailSchema.safeParse(formString(formData, "email"));
  if (!email.success) return { error: "Enter a valid email address." };

  try {
    const supabase = await createClient();
    await supabase.auth.resetPasswordForEmail(email.data); // its error is ignored on purpose: the reply must not vary
  } catch {
    // a failed send looks the same as a sent one
  }
  return { message: AUTH_MESSAGES.resetRequested };
}
