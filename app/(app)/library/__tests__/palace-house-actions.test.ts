// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const markHouseLearned = vi.fn();
const renameRoute = vi.fn();
const saveRoutePlaces = vi.fn();
const createPalace = vi.fn();
const revalidatePath = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("@/lib/self-mastery/palaces/store", async (orig) => ({
  ...(await orig<typeof import("@/lib/self-mastery/palaces/store")>()),
  markHouseLearned: (...a: unknown[]) => markHouseLearned(...a),
  renameRoute: (...a: unknown[]) => renameRoute(...a),
  saveRoutePlaces: (...a: unknown[]) => saveRoutePlaces(...a),
  createPalace: (...a: unknown[]) => createPalace(...a),
}));

import { buildPalace, learnHouse, saveRoute } from "../palaces/palace-actions";
import { HOUSE_LOCKED, HOUSE_NOT_LEARNED } from "@/lib/self-mastery/palaces/store";

const H = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "client", userId: "user-1" });
  markHouseLearned.mockResolvedValue(true);
  renameRoute.mockResolvedValue(true);
  saveRoutePlaces.mockResolvedValue(undefined);
  createPalace.mockResolvedValue("pal");
});

describe("learning the house", () => {
  it("signed out: nothing is marked", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(learnHouse(H)).rejects.toThrow("Not authenticated");
    expect(markHouseLearned).not.toHaveBeenCalled();
  });

  it("marks the person's own house route, then refreshes the pages", async () => {
    expect(await learnHouse(H)).toEqual({ ok: true });
    expect(markHouseLearned).toHaveBeenCalledWith("client", "user-1", H);
    expect(revalidatePath).toHaveBeenCalledWith("/library/palaces");
    expect(revalidatePath).toHaveBeenCalledWith("/library/palaces/house/tour");
  });

  it("an id that isn't one, or not their house route: words, nothing marked", async () => {
    expect(await learnHouse("nope")).toMatchObject({ ok: false });
    expect(markHouseLearned).not.toHaveBeenCalled();
    markHouseLearned.mockResolvedValue(false);
    expect(await learnHouse(H)).toEqual({ ok: false, message: "Your house route isn't there any more. Reload the page." });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("a failed write is told in words, never thrown", async () => {
    markHouseLearned.mockRejectedValue(new Error("boom"));
    expect(await learnHouse(H)).toEqual({ ok: false, message: "Couldn't save that you know the house. Try again." });
  });
});

describe("the house can't be changed", () => {
  it("saving a house route is refused with words", async () => {
    renameRoute.mockRejectedValue(new Error(HOUSE_LOCKED));
    const out = await saveRoute({ routeId: H, name: "My house", places: [{ name: "Sofa" }] });
    expect(out).toMatchObject({ ok: false, reason: "invalid" });
    expect(out.ok ? "" : out.message).toMatch(/can't be changed/);
    expect(saveRoutePlaces).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("building on the house", () => {
  it("an unlearned house route is refused with words", async () => {
    createPalace.mockRejectedValue(new Error(HOUSE_NOT_LEARNED));
    expect(await buildPalace({ routeId: H, title: "Shopping", source: "own", list: "Milk" })).toEqual({
      ok: false,
      reason: "invalid",
      message: "Learn the ULM House first. Take the tour, then build palaces on it.",
    });
  });
});
