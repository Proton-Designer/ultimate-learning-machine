import Link from "next/link";
import { AuthCard } from "@/components/auth/auth-card";
import { AuthForm } from "@/components/auth/auth-form";
import { Field } from "@/components/auth/field";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/validation";
import { signUp } from "../actions";

export default function SignUpPage() {
  return (
    <AuthCard title="Create your account" subtitle="Learn from the books you read">
      <AuthForm action={signUp} submitLabel="Create account" pendingLabel="Creating…">
        <Field id="email" label="Email" type="email" autoComplete="email" />
        <Field id="password" label="Password" type="password" autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} />
        <Field id="confirmPassword" label="Confirm password" type="password" autoComplete="new-password" />
      </AuthForm>
      <p className="text-sm">
        Already have an account?{" "}
        <Link href="/login" className="underline underline-offset-4">
          Sign in
        </Link>
      </p>
    </AuthCard>
  );
}
