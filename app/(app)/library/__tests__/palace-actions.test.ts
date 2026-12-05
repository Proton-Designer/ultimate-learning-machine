// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const createRoute = vi.fn();
const renameRoute = vi.fn();
const saveRoutePlaces = vi.fn();
const deleteRoute = vi.fn();
const listRoutes = vi.fn();
const revalidatePath = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("@/lib/self-mastery/palaces/store", async (orig) => ({
  ...(await orig<typeof import("@/lib/self-mastery/palaces/store")>()),
  createRoute: (...a: unknown[]) => createRoute(...a),
  renameRoute: (...a: unknown[]) => renameRoute(...a),
  saveRoutePlaces: (...a: unknown[]) => saveRoutePlaces(...a),
  deleteRoute: (...a: unknown[]) => deleteRoute(...a),
  listRoutes: (...a: unknown[]) => listRoutes(...a),
}));

import { addStarterRoute, removeRoute, saveRoute } from "../palaces/palace-actions";
import { STARTERS } from "@/lib/self-mastery/palaces/starters";

const R = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const P = "bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "client", userId: "user-1" });
  createRoute.mockResolvedValue(R);
  renameRoute.mockResolvedValue(true);
  saveRoutePlaces.mockResolvedValue(undefined);
  deleteRoute.mockResolvedValue(undefined);
  listRoutes.mockResolvedValue({ available: true, routes: [] });
});

describe("saving a route", () => {
  it("signed out: nothing is saved", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(saveRoute({ name: "Kitchen", places: [{ name: "Fridge" }] })).rejects.toThrow("Not authenticated");
    await expect(addStarterRoute("body")).rejects.toThrow("Not authenticated");
    await expect(removeRoute(R)).rejects.toThrow("Not authenticated");
    expect(createRoute).not.toHaveBeenCalled();
    expect(deleteRoute).not.toHaveBeenCalled();
  });

  it("a new route: made with the session's own client and id, blank places left out", async () => {
    expect(await saveRoute({ name: "Kitchen", places: [{ name: "Washer" }, { name: "  " }, { name: "Fridge" }] })).toEqual({ ok: true, routeId: R });
    expect(createRoute).toHaveBeenCalledWith("client", "user-1", { name: "Kitchen", places: ["Washer", "Fridge"] });
    expect(revalidatePath).toHaveBeenCalledWith("/library/palaces");
  });

  it("an existing route: renamed, then its places saved in the order given", async () => {
    const places = [{ id: P, name: "Fridge" }, { name: "Stove" }];
    expect(await saveRoute({ routeId: R, name: "Kitchen", places })).toEqual({ ok: true, routeId: R });
    expect(renameRoute).toHaveBeenCalledWith("client", "user-1", R, "Kitchen");
    expect(saveRoutePlaces).toHaveBeenCalledWith("client", "user-1", R, places);
    expect(createRoute).not.toHaveBeenCalled();
  });

  it("someone else's route (or a removed one) is not found, and its places are not touched", async () => {
    renameRoute.mockResolvedValue(false);
    expect(await saveRoute({ routeId: R, name: "Kitchen", places: [{ name: "Fridge" }] })).toMatchObject({ ok: false, reason: "not_found" });
    expect(saveRoutePlaces).not.toHaveBeenCalled();
  });

  it("no name, no places, too many, or not a route at all: refused with words, nothing sent", async () => {
    expect(await saveRoute({ name: " ", places: [{ name: "Fridge" }] })).toEqual({ ok: false, reason: "invalid", message: "Give the route a name." });
    expect(await saveRoute({ name: "Kitchen", places: [{ name: " " }] })).toEqual({ ok: false, reason: "invalid", message: "Add at least one place." });
    expect(await saveRoute({ name: "Big", places: Array.from({ length: 201 }, (_, i) => ({ name: `p${i}` })) })).toMatchObject({ ok: false, reason: "invalid" });
    expect(await saveRoute({ routeId: "x", name: "Kitchen", places: [{ name: "Fridge" }] })).toMatchObject({ ok: false, reason: "invalid" });
    expect(await saveRoute(null as never)).toMatchObject({ ok: false, reason: "invalid" });
    expect(createRoute).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("before the database file: says not set up; any other failure: says try again", async () => {
    createRoute.mockRejectedValue({ code: "PGRST205" });
    expect(await saveRoute({ name: "Kitchen", places: [{ name: "Fridge" }] })).toMatchObject({ ok: false, reason: "not_set_up" });
    createRoute.mockRejectedValue(new Error("db"));
    expect(await saveRoute({ name: "Kitchen", places: [{ name: "Fridge" }] })).toMatchObject({ ok: false, reason: "failed" });
  });
});

describe("starter routes", () => {
  it("adds the book's Body List as the person's own copy", async () => {
    expect(await addStarterRoute("body")).toEqual({ ok: true, routeId: R });
    expect(createRoute).toHaveBeenCalledWith("client", "user-1", { name: "Body List", kind: "body", places: STARTERS.body.places });
  });

  it("pressed twice: the first copy is kept, never a second", async () => {
    listRoutes.mockResolvedValue({ available: true, routes: [{ id: "had", name: "Car List", kind: "car", placeCount: 12 }] });
    expect(await addStarterRoute("car")).toEqual({ ok: true, routeId: "had" });
    expect(createRoute).not.toHaveBeenCalled();
  });

  it("an unknown kind, or before the database file: nothing is made", async () => {
    expect(await addStarterRoute("boat" as never)).toMatchObject({ ok: false, reason: "invalid" });
    listRoutes.mockResolvedValue({ available: false, routes: [] });
    expect(await addStarterRoute("body")).toMatchObject({ ok: false, reason: "not_set_up" });
    expect(createRoute).not.toHaveBeenCalled();
  });
});

describe("removing a route", () => {
  it("removes the person's own route", async () => {
    expect(await removeRoute(R)).toEqual({ ok: true });
    expect(deleteRoute).toHaveBeenCalledWith("client", "user-1", R);
  });
  it("a route a palace still uses is refused with words; a failure is not claimed as done", async () => {
    deleteRoute.mockRejectedValue({ code: "23503" });
    expect(await removeRoute(R)).toMatchObject({ ok: false, reason: "in_use" });
    deleteRoute.mockRejectedValue(new Error("db"));
    expect(await removeRoute(R)).toMatchObject({ ok: false, reason: "failed" });
    expect(await removeRoute("x")).toMatchObject({ ok: false, reason: "not_found" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
