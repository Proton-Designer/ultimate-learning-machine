// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const addPhotoStops = vi.fn();
const removePhotoFiles = vi.fn();
const revalidatePath = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("@/lib/self-mastery/palaces/store", async (orig) => ({
  ...(await orig<typeof import("@/lib/self-mastery/palaces/store")>()),
  addPhotoStops: (...a: unknown[]) => addPhotoStops(...a),
  removePhotoFiles: (...a: unknown[]) => removePhotoFiles(...a),
}));

import { addPhotoStopsAction } from "../palaces/palace-actions";
import { PhotoStopError } from "@/lib/self-mastery/palaces/store";

const R = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const P = "bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb";
const K1 = "cccccccc-1111-4111-8111-cccccccccccc";
const K2 = "dddddddd-1111-4111-8111-dddddddddddd";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "client", userId: "user-1" });
  addPhotoStops.mockResolvedValue([
    { id: "n1", name: "Stop 4", position: 2, stillPath: `user-1/photos/${K1}.jpg` },
    { id: "n2", name: "Stop 5", position: 3, stillPath: `user-1/photos/${K2}.jpg` },
  ]);
  removePhotoFiles.mockResolvedValue(undefined);
});

describe("adding photo stops to a route", () => {
  it("signed out: nothing is added", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(addPhotoStopsAction(R, null, [K1])).rejects.toThrow("Not authenticated");
    expect(addPhotoStops).not.toHaveBeenCalled();
  });

  it("adds them with the session's own client and id, after the given place, and refreshes the pages", async () => {
    expect(await addPhotoStopsAction(R, P, [K1, K2])).toEqual({
      ok: true,
      places: [
        { id: "n1", name: "Stop 4" },
        { id: "n2", name: "Stop 5" },
      ],
    });
    expect(addPhotoStops).toHaveBeenCalledWith("client", "user-1", R, P, [K1, K2]);
    expect(revalidatePath).toHaveBeenCalledWith("/library/palaces");
    expect(removePhotoFiles).not.toHaveBeenCalled();
  });

  it("refuses what isn't an id, or more than 20 photos, without touching anything", async () => {
    expect(await addPhotoStopsAction("nope", null, [K1])).toMatchObject({ ok: false, reason: "invalid" });
    expect(await addPhotoStopsAction(R, null, ["../../x"])).toMatchObject({ ok: false, reason: "invalid" });
    expect(await addPhotoStopsAction(R, null, [])).toMatchObject({ ok: false, reason: "invalid" });
    expect(await addPhotoStopsAction(R, null, Array.from({ length: 21 }, () => K1))).toMatchObject({ ok: false, reason: "invalid" });
    expect(addPhotoStops).not.toHaveBeenCalled();
  });

  it("says when the route is full, and removes the uploaded photos (only from the person's own folder)", async () => {
    addPhotoStops.mockRejectedValue(new PhotoStopError("too_many", "This route has room for 1 more place."));
    expect(await addPhotoStopsAction(R, null, [K1, K2])).toEqual({ ok: false, reason: "too_many", message: "This route has room for 1 more place." });
    expect(removePhotoFiles).toHaveBeenCalledWith("client", "user-1", [`user-1/photos/${K1}.jpg`, `user-1/photos/${K2}.jpg`]);
  });

  it("not the person's route: not found", async () => {
    addPhotoStops.mockRejectedValue(new PhotoStopError("not_found", "This route isn't there any more."));
    expect(await addPhotoStopsAction(R, null, [K1])).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("a photo already on the route is kept", async () => {
    addPhotoStops.mockRejectedValue(new PhotoStopError("duplicate", "That photo is already a stop on this route."));
    expect(await addPhotoStopsAction(R, null, [K1])).toMatchObject({ ok: false, reason: "invalid" });
    expect(removePhotoFiles).not.toHaveBeenCalled();
  });

  it("never throws: the database without the photo-stop rule, or any other failure, comes back as words", async () => {
    addPhotoStops.mockRejectedValue({ code: "23514" });
    expect(await addPhotoStopsAction(R, null, [K1])).toMatchObject({ ok: false, reason: "not_set_up" });
    addPhotoStops.mockRejectedValue(new Error("boom"));
    removePhotoFiles.mockRejectedValue(new Error("storage down"));
    expect(await addPhotoStopsAction(R, null, [K1])).toEqual({ ok: false, reason: "failed", message: "Couldn't add the photo stops. Try again." });
  });
});
