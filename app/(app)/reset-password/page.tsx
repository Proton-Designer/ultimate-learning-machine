import { AuthCard } from "@/components/auth/auth-card";
import { AuthForm } from "@/components/auth/auth-form";
import { Field } from "@/components/auth/field";
import { requirePageUser } from "@/lib/supabase/auth";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/validation";
import { updatePassword } from "../actions";

export default async function ResetPasswordPage() {
  await requirePageUser();
  return (
    <AuthCard title="Choose a new password" subtitle="For the account you are signed in to">
      <AuthForm action={updatePassword} submitLabel="Update password" pendingLabel="Updating…">
        <Field id="password" label="New password" type="password" autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} />
        <Field id="confirmPassword" label="Confirm new password" type="password" autoComplete="new-password" />
      </AuthForm>
    </AuthCard>
  );
}
