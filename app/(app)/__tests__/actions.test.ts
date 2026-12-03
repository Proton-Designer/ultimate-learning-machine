import { beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_MESSAGES } from "@/lib/auth/messages";

const authSignOut = vi.fn();
const updateUser = vi.fn();
const getAuthedUser = vi.fn();
const redirectMock = vi.fn();
const revalidatePathMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { signOut: authSignOut, updateUser } }),
}));
vi.mock("@/lib/supabase/auth", () => ({ getAuthedUser: () => getAuthedUser() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirectMock(to) }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePathMock(...a) }));
const endAllConnections = vi.fn();
vi.mock("@/lib/mcp/connections", () => ({ endAllConnectionsSafely: (...a: unknown[]) => endAllConnections(...a) }));

import { signOut, updatePassword } from "../actions";

const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};

class Redirected extends Error {}
beforeEach(() => {
  for (const m of [authSignOut, updateUser, getAuthedUser, redirectMock, revalidatePathMock, endAllConnections]) m.mockReset();
  endAllConnections.mockResolvedValue({ ok: true, ended: 0, message: "There was nothing to end." });
  redirectMock.mockImplementation((to: string) => {
    throw new Redirected(to);
  });
});

describe("signOut", () => {
  it("ends the session, clears cached pages and goes to /login", async () => {
    authSignOut.mockResolvedValue({ error: null });
    await expect(signOut()).rejects.toThrow("/login");
    expect(authSignOut).toHaveBeenCalledTimes(1);
    expect(revalidatePathMock).toHaveBeenCalledWith("/", "layout");
  });
});

describe("signOut when the sign-in service cannot be reached (15d point 4)", () => {
  it("drops this browser's session locally too, and still goes to /login", async () => {
    authSignOut.mockResolvedValueOnce({ error: { message: "fetch failed", status: 0 } }).mockResolvedValueOnce({ error: null });
    await expect(signOut()).rejects.toThrow("/login");
    expect(authSignOut).toHaveBeenCalledTimes(2);
    expect(authSignOut).toHaveBeenLastCalledWith({ scope: "local" });
  });
  it("does not go to /login without having tried to end the session even when the first call throws", async () => {
    authSignOut.mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce({ error: null });
    await expect(signOut()).rejects.toThrow("/login");
    expect(authSignOut).toHaveBeenLastCalledWith({ scope: "local" });
  });
});

describe("updatePassword", () => {
  const ok = { password: "a brand new pw", confirmPassword: "a brand new pw" };

  it("sends a signed-out caller to /login and changes nothing", async () => {
    getAuthedUser.mockResolvedValue(null);
    await expect(updatePassword({}, form(ok))).rejects.toThrow("/login");
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("sets the password, ends the other sessions and goes home", async () => {
    getAuthedUser.mockResolvedValue({ id: "u", email: "a@b.co" });
    updateUser.mockResolvedValue({ error: null });
    authSignOut.mockResolvedValue({ error: null });
    await expect(updatePassword({}, form(ok))).rejects.toThrow("/home");
    expect(updateUser).toHaveBeenCalledWith({ password: "a brand new pw" });
    expect(authSignOut).toHaveBeenCalledWith({ scope: "others" });
  });

  it("also ends EVERY connected AI app of the person (14d), after the password is set and the other sessions are ended, and only for the person from the session", async () => {
    getAuthedUser.mockResolvedValue({ id: "u", email: "a@b.co" });
    updateUser.mockResolvedValue({ error: null });
    authSignOut.mockResolvedValue({ error: null });
    const order: string[] = [];
    updateUser.mockImplementation(async () => (order.push("password"), { error: null }));
    authSignOut.mockImplementation(async () => (order.push("sessions"), { error: null }));
    endAllConnections.mockImplementation(async () => (order.push("apps"), { ok: true, ended: 2, message: "Ended all 2 connections." }));
    await expect(updatePassword({}, form(ok))).rejects.toThrow("/home");
    expect(order).toEqual(["password", "sessions", "apps"]);
    expect(endAllConnections).toHaveBeenCalledTimes(1);
    expect(endAllConnections.mock.calls[0]![1]).toBe("u");
  });

  it("if the apps could NOT be ended the password stays changed and the person is sent to the Connected AI apps section with the warning (never to the plain home page)", async () => {
    getAuthedUser.mockResolvedValue({ id: "u", email: "a@b.co" });
    updateUser.mockResolvedValue({ error: null });
    authSignOut.mockResolvedValue({ error: null });
    endAllConnections.mockResolvedValue({ ok: false, ended: 0, message: "That didn't work" });
    await expect(updatePassword({}, form(ok))).rejects.toThrow("/settings?connections=failed#connected-apps");
    expect(updateUser).toHaveBeenCalled();
  });

  it("ending the apps that THROWS is the same as failing: the warning page, not a crash and not home", async () => {
    getAuthedUser.mockResolvedValue({ id: "u", email: "a@b.co" });
    updateUser.mockResolvedValue({ error: null });
    authSignOut.mockResolvedValue({ error: null });
    endAllConnections.mockRejectedValue(new Error("boom"));
    await expect(updatePassword({}, form(ok))).rejects.toThrow("/settings?connections=failed#connected-apps");
  });

  it.each([
    ["answers with an error", () => authSignOut.mockResolvedValue({ error: { message: "x" } })],
    ["throws", () => authSignOut.mockRejectedValue(new Error("down"))],
  ])("if signing out the other devices %s, never the plain success page: Settings says so, and the apps are still ended", async (_n, arrange) => {
    getAuthedUser.mockResolvedValue({ id: "u", email: "a@b.co" });
    updateUser.mockResolvedValue({ error: null });
    arrange();
    await expect(updatePassword({}, form(ok))).rejects.toThrow("/settings?sessions=failed#connected-apps");
    expect(endAllConnections).toHaveBeenCalledTimes(1);
  });

  it("if both fail, both are said", async () => {
    getAuthedUser.mockResolvedValue({ id: "u", email: "a@b.co" });
    updateUser.mockResolvedValue({ error: null });
    authSignOut.mockResolvedValue({ error: { message: "x" } });
    endAllConnections.mockResolvedValue({ ok: false, ended: 0, message: "no" });
    await expect(updatePassword({}, form(ok))).rejects.toThrow("/settings?connections=failed&sessions=failed#connected-apps");
  });

  it("a refused password, a signed-out caller and a bad form end no connection", async () => {
    getAuthedUser.mockResolvedValue({ id: "u", email: null });
    updateUser.mockResolvedValue({ error: { message: "x" } });
    await updatePassword({}, form(ok));
    await updatePassword({}, form({ password: "a brand new pw", confirmPassword: "other" }));
    getAuthedUser.mockResolvedValue(null);
    await expect(updatePassword({}, form(ok))).rejects.toThrow("/login");
    expect(endAllConnections).not.toHaveBeenCalled();
  });

  it("validates before calling the server", async () => {
    getAuthedUser.mockResolvedValue({ id: "u", email: null });
    expect(await updatePassword({}, form({ password: "a brand new pw", confirmPassword: "other" }))).toEqual({ error: AUTH_MESSAGES.passwordMismatch });
    expect((await updatePassword({}, form({ password: "short", confirmPassword: "short" }))).error).toMatch(/at least 8/);
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("shows a fixed text when the server refuses", async () => {
    getAuthedUser.mockResolvedValue({ id: "u", email: null });
    updateUser.mockResolvedValue({ error: { message: "SECRET internal detail" } });
    const r = await updatePassword({}, form(ok));
    expect(r).toEqual({ error: AUTH_MESSAGES.resetFailed });
    expect(authSignOut).not.toHaveBeenCalled();
  });
});
