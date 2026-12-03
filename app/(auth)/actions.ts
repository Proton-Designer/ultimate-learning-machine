"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/auth/safe-next";
import { AUTH_MESSAGES } from "@/lib/auth/messages";
import { emailSchema, formString, newPasswordSchema, signInPasswordSchema } from "@/lib/auth/validation";
import { HOME_PATH } from "@/lib/auth/route-access";
import { isServiceUnavailable } from "@/lib/supabase/availability";
import type { AuthFormState } from "@/lib/auth/form-state";

/** Is this the auth server telling us to slow down? Only that case gets its own text; everything else is one message. */
function isRateLimited(error: { status?: number; code?: string }): boolean {
  return error.status === 429 || error.code === "over_request_rate_limit" || error.code === "over_email_send_rate_limit";
}

/**
 * One line in the server log for a refused sign-up or reset email, so the cause can be read from the host's log. ONLY the provider's error
 * code, and only when it has the shape of a code: never the email, the password or the provider's message (which can quote the address).
 */
function logAuthRefusal(action: "sign-up" | "password reset", code: unknown): void {
  const safe = typeof code === "string" && /^[a-z0-9_]{1,64}$/.test(code) ? code : "unknown";
  console.warn(`[auth] ${action} refused: code=${safe}`);
}

/** What the person typed in the Email box, to hand back after a failed try (P2). Bounded; the password is never handed back. */
function typedEmail(formData: FormData): string {
  return formString(formData, "email").slice(0, 320);
}

export async function signIn(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const typed = typedEmail(formData);
  const email = emailSchema.safeParse(formString(formData, "email"));
  const password = signInPasswordSchema.safeParse(formString(formData, "password"));
  if (!email.success || !password.success) return { error: AUTH_MESSAGES.signInFailed, email: typed };

  const supabase = await createClient();
  let error: { status?: number; code?: string } | null;
  try {
    ({ error } = await supabase.auth.signInWithPassword({ email: email.data, password: password.data }));
  } catch (e) {
    if (!isServiceUnavailable(e)) throw e;
    return { error: AUTH_MESSAGES.unavailable, email: typed };
  }
  if (error) {
    // A service that cannot answer is not a wrong password: say so, instead of "check your email and password".
    if (isServiceUnavailable(error)) return { error: AUTH_MESSAGES.unavailable, email: typed };
    return { error: isRateLimited(error) ? AUTH_MESSAGES.tooManyAttempts : AUTH_MESSAGES.signInFailed, email: typed };
  }

  // A different person may sign in on this device next: drop every cached page of the previous session.
  revalidatePath("/", "layout");
  redirect(safeNextPath(formString(formData, "next")) ?? HOME_PATH);
}

export async function signUp(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = emailSchema.safeParse(formString(formData, "email"));
  const typed = typedEmail(formData);
  if (!email.success) return { error: "Enter a valid email address.", email: typed };

  const password = newPasswordSchema.safeParse(formString(formData, "password"));
  if (!password.success) return { error: password.error.issues[0]?.message ?? AUTH_MESSAGES.signUpFailed, email: typed };
  if (formString(formData, "password") !== formString(formData, "confirmPassword")) {
    return { error: AUTH_MESSAGES.passwordMismatch, email: typed };
  }

  const supabase = await createClient();
  let result: Awaited<ReturnType<typeof supabase.auth.signUp>>;
  try {
    result = await supabase.auth.signUp({ email: email.data, password: password.data });
  } catch (e) {
    if (!isServiceUnavailable(e)) throw e;
    return { error: AUTH_MESSAGES.unavailable, email: typed };
  }
  const { data, error } = result;

  if (error) {
    if (error.code !== "user_already_exists") logAuthRefusal("sign-up", error.code);
    // A service that cannot answer is not a refused sign-up: say so (it depends on the service, never on the address).
    if (isServiceUnavailable(error)) return { error: AUTH_MESSAGES.unavailable, email: typed };
    // The sending limit of the email service is not the person's fault and waiting minutes will not help: say what is wrong.
    if (error.code === "over_email_send_rate_limit") return { error: AUTH_MESSAGES.emailSendLimit, email: typed };
    if (isRateLimited(error)) return { error: AUTH_MESSAGES.tooManyAttempts, email: typed };
    // "User already registered" (when email confirmation is off) must look exactly like a new account.
    if (error.code === "user_already_exists") return { message: AUTH_MESSAGES.signUpCheckEmail };
    if (error.code === "weak_password") return { error: "Choose a stronger password.", email: typed };
    return { error: AUTH_MESSAGES.signUpFailed, email: typed };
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

  // The reply must not vary with the account (a failed send looks the same as a sent one): its error is ignored, EXCEPT an outage, which says
  // nothing about the address and is told to the person, because "we sent a link" would be untrue.
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.resetPasswordForEmail(email.data);
    if (error) logAuthRefusal("password reset", (error as { code?: unknown }).code);
    if (error && isServiceUnavailable(error)) return { error: AUTH_MESSAGES.unavailable, email: typedEmail(formData) };
  } catch (e) {
    if (isServiceUnavailable(e)) return { error: AUTH_MESSAGES.unavailable, email: typedEmail(formData) };
  }
  return { message: AUTH_MESSAGES.resetRequested };
}
