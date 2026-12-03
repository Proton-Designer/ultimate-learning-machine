"use client";
import { useActionState, type ReactNode } from "react";
import type { AuthFormState } from "@/lib/auth/form-state";
import { SubmitButton } from "./submit-button";
import { AuthFormStateContext } from "./auth-form-state";

/** One form shell for every auth screen: shows the action's error or message, and passes hidden fields through. */
export function AuthForm(props: {
  action: (prev: AuthFormState, formData: FormData) => Promise<AuthFormState>;
  submitLabel: string;
  pendingLabel: string;
  hidden?: Record<string, string>;
  children: ReactNode;
}) {
  const [state, formAction] = useActionState(props.action, {} as AuthFormState);
  return (
    <form action={formAction} className="flex flex-col gap-4">
      {Object.entries(props.hidden ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <AuthFormStateContext.Provider value={state}>{props.children}</AuthFormStateContext.Provider>
      {state.error ? (
        <p role="alert" className="text-sm text-red-600">
          {state.error}
        </p>
      ) : null}
      {state.message ? (
        <p role="status" className="text-sm">
          {state.message}
        </p>
      ) : null}
      <SubmitButton label={props.submitLabel} pendingLabel={props.pendingLabel} />
    </form>
  );
}
