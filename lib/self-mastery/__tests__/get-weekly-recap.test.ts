import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const getWeeklyRecap = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("../weekly-recap", () => ({ getWeeklyRecap: (...a: unknown[]) => getWeeklyRecap(...a) }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));

const { getWeeklyRecapForCaller } = await import("../get-weekly-recap");

describe("getWeeklyRecapForCaller", () => {
  beforeEach(() => {
    requireUser.mockReset().mockResolvedValue({ supabase: { tag: "mine" }, userId: "u-1" });
    getWeeklyRecap.mockReset();
  });
  it("asks for the signed-in person's own recap with their own client", async () => {
    getWeeklyRecap.mockResolvedValue({ kind: "too_little" });
    expect(await getWeeklyRecapForCaller()).toEqual({ kind: "too_little" });
    expect(getWeeklyRecap).toHaveBeenCalledWith({ tag: "mine" }, "u-1", expect.any(Date));
  });
  it("a failure while working it out gives null (the page then says so) instead of failing the library", async () => {
    getWeeklyRecap.mockRejectedValue(new Error("db down"));
    expect(await getWeeklyRecapForCaller()).toBeNull();
  });
  it("no session: it throws (the page's own check has already sent the person to sign in)", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(getWeeklyRecapForCaller()).rejects.toThrow("Not authenticated");
    expect(getWeeklyRecap).not.toHaveBeenCalled();
  });
});
