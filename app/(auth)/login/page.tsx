import Link from "next/link";
import { AuthCard } from "@/components/auth/auth-card";
import { AuthForm } from "@/components/auth/auth-form";
import { Field } from "@/components/auth/field";
import { AUTH_MESSAGES } from "@/lib/auth/messages";
import { safeNextPath } from "@/lib/auth/safe-next";
import { signIn } from "../actions";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; link?: string; deleted?: string }> }) {
  const { next: rawNext, link, deleted } = await searchParams;
  const next = safeNextPath(rawNext);

  return (
    <AuthCard title="ULM" subtitle="Sign in to continue">
      {deleted === "1" ? (
        <p role="status" className="text-sm">
          {AUTH_MESSAGES.accountDeleted}
        </p>
      ) : null}
      {link === "invalid" ? (
        <p role="alert" className="text-sm text-red-600">
          {AUTH_MESSAGES.linkInvalid}
        </p>
      ) : null}
      <AuthForm action={signIn} submitLabel="Sign in" pendingLabel="Signing in…" hidden={next ? { next } : undefined}>
        <Field id="email" label="Email" type="email" autoComplete="email" />
        <Field id="password" label="Password" type="password" autoComplete="current-password" />
      </AuthForm>
      <div className="flex justify-between text-sm">
        <Link href="/forgot-password" className="underline underline-offset-4 max-sm:inline-flex max-sm:min-h-11 max-sm:min-w-11 max-sm:items-center max-sm:justify-center">
          Forgot password?
        </Link>
        <Link href="/signup" className="underline underline-offset-4 max-sm:inline-flex max-sm:min-h-11 max-sm:min-w-11 max-sm:items-center max-sm:justify-center">
          Create an account
        </Link>
      </div>
    </AuthCard>
  );
}
