import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AuthForm } from "../auth-form";
import { Field } from "../field";

describe("AuthForm", () => {
  it("shows the action's error text and keeps hidden fields", async () => {
    const action = vi.fn(async () => ({ error: "We couldn't sign you in." }));
    const { container } = render(
      <AuthForm action={action} submitLabel="Sign in" pendingLabel="Signing in…" hidden={{ next: "/home" }}>
        <Field id="email" label="Email" type="email" autoComplete="email" />
      </AuthForm>,
    );
    expect((container.querySelector('input[name="next"]') as HTMLInputElement).value).toBe("/home");
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("We couldn't sign you in."));
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("keeps the email after a failed try and empties the password (P2)", async () => {
    const action = vi.fn(async () => ({ error: "We couldn't sign you in.", email: "a@b.co" }));
    render(
      <AuthForm action={action} submitLabel="Sign in" pendingLabel="Signing in…">
        <Field id="email" label="Email" type="email" autoComplete="email" />
        <Field id="password" label="Password" type="password" autoComplete="current-password" />
      </AuthForm>,
    );
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("We couldn't sign you in."));
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("a@b.co");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
  });

  it("starts with an empty email on a fresh form", () => {
    render(
      <AuthForm action={vi.fn(async () => ({}))} submitLabel="Sign in" pendingLabel="Signing in…">
        <Field id="email" label="Email" type="email" autoComplete="email" />
      </AuthForm>,
    );
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("");
  });

  it("shows a plain message when the action returns one", async () => {
    const action = vi.fn(async () => ({ message: "Check your email." }));
    render(
      <AuthForm action={action} submitLabel="Send" pendingLabel="Sending…">
        <Field id="email" label="Email" type="email" autoComplete="email" />
      </AuthForm>,
    );
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@b.co" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Check your email."));
  });
});
