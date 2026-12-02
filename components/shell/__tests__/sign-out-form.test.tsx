import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const signOut = vi.fn();
const removePushSubscription = vi.fn();
const forget = vi.fn();
vi.mock("@/app/(app)/actions", () => ({ signOut: () => signOut() }));
vi.mock("@/app/(app)/settings/notification-actions", () => ({ removePushSubscription: (e: string) => removePushSubscription(e) }));
vi.mock("@/lib/pwa/push-subscribe", () => ({ forgetDeviceOnSignOut: (r: unknown) => forget(r) }));

import { SignOutForm } from "../sign-out-form";

beforeEach(() => {
  [signOut, removePushSubscription, forget].forEach((m) => m.mockReset());
  signOut.mockResolvedValue(undefined);
  forget.mockResolvedValue(undefined);
});

describe("SignOutForm", () => {
  it("shows the email and a Sign out button", () => {
    render(<SignOutForm email="reader@example.com" />);
    expect(screen.getByText("reader@example.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });
  it("lets this device forget the person's notifications FIRST (with the remove action), then signs out", async () => {
    const order: string[] = [];
    forget.mockImplementation(async () => void order.push("forget"));
    signOut.mockImplementation(async () => void order.push("signOut"));
    render(<SignOutForm email={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(order).toEqual(["forget", "signOut"]);
    // what it hands over is the server's remove action
    await (forget.mock.calls[0][0] as (e: string) => Promise<unknown>)("https://a.push.example.net/x");
    expect(removePushSubscription).toHaveBeenCalledWith("https://a.push.example.net/x");
  });
  it("signs out even when forgetting the device did nothing (no subscription on this browser)", async () => {
    forget.mockResolvedValue(undefined);
    render(<SignOutForm email={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });
});
