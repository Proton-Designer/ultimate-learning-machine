// Who kept ratings are saved for: only the person whose download they were practised in, asked for by that person's own session.
import { beforeEach, describe, expect, it, vi } from "vitest";

const save = vi.fn();
const revalidate = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidate(p) }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: async () => ({ supabase: "their client", userId: "me" }) }));
vi.mock("@/lib/offline/pack", () => ({ buildOfflinePack: vi.fn() }));
vi.mock("@/lib/offline/save-ratings", async () => {
  const { z } = await import("zod");
  return { SentList: z.array(z.unknown()).max(50), saveKeptRatings: (...a: unknown[]) => save(...a) };
});
import { saveOfflineRatings } from "../offline-actions";

beforeEach(() => {
  save.mockReset().mockResolvedValue({ results: [{ id: "a", outcome: "saved" }], stopped: null });
  revalidate.mockReset();
});

describe("saveOfflineRatings", () => {
  it("saves for the session's own person, with their client", async () => {
    expect(await saveOfflineRatings("me", [{ id: "a" }])).toEqual({ results: [{ id: "a", outcome: "saved" }], stopped: null });
    expect(save).toHaveBeenCalledWith("their client", "me", [{ id: "a" }]);
    expect(revalidate.mock.calls.map((c) => c[0])).toEqual(["/library", "/review"]);
  });
  it("another person's ratings are not looked at", async () => {
    for (const owner of ["someone else", "", "ME"]) expect(await saveOfflineRatings(owner, [{ id: "a" }])).toEqual({ results: [], stopped: "other_person" });
    expect(save).not.toHaveBeenCalled();
    expect(revalidate).not.toHaveBeenCalled();
  });
  it("more than 50 at once, or no list, saves nothing", async () => {
    for (const bad of [Array.from({ length: 51 }, () => ({})), "x", null]) expect(await saveOfflineRatings("me", bad)).toEqual({ results: [], stopped: "failed" });
    expect(save).not.toHaveBeenCalled();
  });
  it("nothing saved: no page is refreshed", async () => {
    save.mockResolvedValue({ results: [{ id: "a", outcome: "paused" }], stopped: null });
    await saveOfflineRatings("me", []);
    expect(revalidate).not.toHaveBeenCalled();
  });
});
