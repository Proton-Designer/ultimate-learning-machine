// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const loadAbout = vi.fn();
const saveAbout = vi.fn();
const revalidatePath = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/self-mastery/own-context/store", () => ({ loadAbout: (...a: unknown[]) => loadAbout(...a), saveAbout: (...a: unknown[]) => saveAbout(...a) }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import { getAboutYou, saveAboutYou } from "../about-actions";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "client", userId: "user-1" });
  loadAbout.mockResolvedValue({ available: true, about: { role: "r", businesses: "", goals: "" } });
  saveAbout.mockResolvedValue(undefined);
});

describe("About you actions", () => {
  it("signed out: nothing is read or written", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(getAboutYou()).rejects.toThrow("Not authenticated");
    await expect(saveAboutYou({ role: "x", businesses: "", goals: "" })).rejects.toThrow("Not authenticated");
    expect(loadAbout).not.toHaveBeenCalled();
    expect(saveAbout).not.toHaveBeenCalled();
  });
  it("read the session's own; a failed read does not break Settings", async () => {
    expect(await getAboutYou()).toMatchObject({ available: true });
    expect(loadAbout).toHaveBeenCalledWith("client", "user-1");
    loadAbout.mockRejectedValue(new Error("db"));
    expect(await getAboutYou()).toEqual({ available: "unknown" });
  });
  it("saves the cleaned fields for the session's own id, whatever else was sent", async () => {
    expect(await saveAboutYou({ role: " r ", businesses: "b", goals: "", user_id: "someone-else" } as never)).toEqual({ ok: true, about: { role: "r", businesses: "b", goals: "" } });
    expect(saveAbout).toHaveBeenCalledWith("client", "user-1", { role: "r", businesses: "b", goals: "" });
  });
  it("refuses what is too long or not text, writing nothing", async () => {
    expect((await saveAboutYou({ role: "a".repeat(201), businesses: "", goals: "" })).ok).toBe(false);
    expect((await saveAboutYou(null as never)).ok).toBe(false);
    expect(saveAbout).not.toHaveBeenCalled();
  });
  it("a failed write is not claimed and never shows database words", async () => {
    saveAbout.mockRejectedValue(new Error("duplicate key violates constraint"));
    expect(await saveAboutYou({ role: "r", businesses: "", goals: "" })).toEqual({ ok: false, message: "Couldn't save that. Try again." });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
