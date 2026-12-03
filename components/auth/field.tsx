"use client";
import { useContext } from "react";
import { AuthFormStateContext } from "./auth-form-state";

/**
 * One labelled box of an auth form. The Email box starts with the address the last failed try handed back (P2); React empties a
 * form after its action finishes, so the value has to come back through defaultValue. Nothing else is ever handed back, never a password.
 */
export function Field(props: { id: string; label: string; type: string; autoComplete: string; minLength?: number }) {
  const state = useContext(AuthFormStateContext);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={props.id} className="text-sm font-medium">
        {props.label}
      </label>
      <input
        id={props.id}
        name={props.id}
        type={props.type}
        autoComplete={props.autoComplete}
        minLength={props.minLength}
        required
        defaultValue={props.id === "email" ? state.email : undefined}
        className="rounded-md border border-foreground/20 bg-transparent px-3 py-2 text-sm"
      />
    </div>
  );
}
