import { describe, expect, it, vi } from "vitest";

const loadWeakSpots = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("react", async (original) => ({ ...(await original<object>()), cache: <T,>(f: T) => f }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: async () => ({ supabase: "their client", userId: "u1" }), getProfile: async () => ({ timezone: "Asia/Dubai" }) }));
vi.mock("../weak-spots/store", () => ({ loadWeakSpots: (...a: unknown[]) => loadWeakSpots(...a) }));

const { getSureMisses } = await import("../get-sure-misses");

describe("the sure-and-missed ideas of the signed-in person", () => {
  it("reads their own weak spots in their time zone and keeps those with a miss after Sure", async () => {
    loadWeakSpots.mockResolvedValue([{ lessonId: "a", lastSureMissAt: null }, { lessonId: "b", lastSureMissAt: "2026-12-01T00:00:00Z" }]);
    await expect(getSureMisses()).resolves.toEqual({ shown: [{ lessonId: "b", lastSureMissAt: "2026-12-01T00:00:00Z" }], total: 1 });
    expect(loadWeakSpots).toHaveBeenCalledWith("their client", "u1", "Asia/Dubai");
  });
  it("a failed read is thrown, never none", async () => {
    loadWeakSpots.mockRejectedValue(new Error("db down"));
    await expect(getSureMisses()).rejects.toThrow("db down");
  });
});
