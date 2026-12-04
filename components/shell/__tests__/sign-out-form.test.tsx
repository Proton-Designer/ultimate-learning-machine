import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const signOut = vi.fn();
const removePushSubscription = vi.fn();
const forget = vi.fn();
vi.mock("@/app/(app)/actions", () => ({ signOut: () => signOut() }));
vi.mock("@/app/(app)/settings/notification-actions", () => ({ removePushSubscription: (e: string) => removePushSubscription(e) }));
const localSignOut = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: (o: unknown) => localSignOut(o) } }) }));
vi.mock("@/lib/pwa/push-subscribe", () => ({ forgetDeviceOnSignOut: (r: unknown) => forget(r) }));

import { SignOutForm } from "../sign-out-form";
import { RATING_PREFIX } from "@/lib/offline/ratings-rules";
import { waitingRatings } from "@/lib/offline/ratings";

beforeEach(() => {
  [signOut, removePushSubscription, forget, localSignOut].forEach((m) => m.mockReset());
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

  it("when the server cannot be reached, drops the session in this browser and goes to the sign-in page (signing out always works)", async () => {
    const fake = { href: "http://localhost/library" };
    vi.stubGlobal("location", fake);
    signOut.mockRejectedValue(new Error("masked"));
    localSignOut.mockResolvedValue({ error: null });
    render(<SignOutForm email={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(fake.href).toBe("/login"));
    expect(localSignOut).toHaveBeenCalledWith({ scope: "local" });
    vi.unstubAllGlobals();
  });

  it("does nothing more after a normal sign-out (the redirect does the rest)", async () => {
    const fake = { href: "http://localhost/library" };
    vi.stubGlobal("location", fake);
    render(<SignOutForm email={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(fake.href).toBe("http://localhost/library");
    expect(localSignOut).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("SignOutForm while offline ratings wait", () => {
  const put = (id: string, owner: string) => localStorage.setItem(RATING_PREFIX + id, JSON.stringify({ v: 1, id, card: "c", rating: 3, at: Date.now(), elapsed: 0, owner, downloadedAt: "2026-12-01T00:00:00Z" }));
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  beforeEach(() => localStorage.clear());

  it("the first press only says they would be lost; staying signs nobody out and keeps them", async () => {
    put("a", "me");
    put("b", "me");
    render(<SignOutForm email={null} userId="me" />);
    press("Sign out");
    expect(await screen.findByRole("alert")).toHaveTextContent("2 ratings from offline practice aren't saved yet. Signing out loses them.");
    press("Stay signed in");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(signOut).not.toHaveBeenCalled();
    expect(forget).not.toHaveBeenCalled();
    expect(waitingRatings("me")).toHaveLength(2);
  });
  it("'Sign out anyway' signs out and takes this person's ratings off the device, nobody else's", async () => {
    put("a", "me");
    put("b", "them");
    render(<SignOutForm email={null} userId="me" />);
    press("Sign out");
    expect(await screen.findByRole("alert")).toHaveTextContent("1 rating from offline practice isn't saved yet. Signing out loses it.");
    press("Sign out anyway");
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(waitingRatings("me")).toEqual([]);
    expect(waitingRatings("them")).toHaveLength(1);
  });
  it("with nothing of one's own waiting it signs out at once", async () => {
    put("b", "them");
    render(<SignOutForm email={null} userId="me" />);
    press("Sign out");
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(waitingRatings("them")).toHaveLength(1);
  });
});
