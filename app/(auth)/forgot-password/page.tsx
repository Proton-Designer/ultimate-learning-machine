import Link from "next/link";
import { AuthCard } from "@/components/auth/auth-card";
import { AuthForm } from "@/components/auth/auth-form";
import { Field } from "@/components/auth/field";
import { requestPasswordReset } from "../actions";

export default function ForgotPasswordPage() {
  return (
    <AuthCard title="Reset your password" subtitle="We'll email you a link">
      <AuthForm action={requestPasswordReset} submitLabel="Send link" pendingLabel="Sending…">
        <Field id="email" label="Email" type="email" autoComplete="email" />
      </AuthForm>
      <Link href="/login" className="text-sm underline underline-offset-4 max-sm:inline-flex max-sm:min-h-11 max-sm:min-w-11 max-sm:items-center max-sm:justify-center">
        Back to sign in
      </Link>
    </AuthCard>
  );
}
