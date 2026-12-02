import { beforeEach, describe, expect, it, vi } from "vitest";

const getClaims = vi.fn();
const maybeSingle = vi.fn();
const upsert = vi.fn();
const from = vi.fn();

vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
const redirectMock = vi.fn((to: string) => {
  throw new Error(`NEXT_REDIRECT:${to}`);
});
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirectMock(to) }));
vi.mock("../server", () => ({
  createClient: async () => ({ auth: { getClaims }, from }),
}));

import { getAuthedUser, getProfile, requirePageUser, requireUser } from "../auth";

beforeEach(() => {
  for (const m of [getClaims, maybeSingle, upsert, from]) m.mockReset();
  from.mockImplementation(() => ({
    select: () => ({ eq: () => ({ maybeSingle }) }),
    upsert,
  }));
});

describe("getAuthedUser", () => {
  it("returns the verified id and email", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u1", email: "a@b.co" } }, error: null });
    expect(await getAuthedUser()).toEqual({ id: "u1", email: "a@b.co" });
  });
  it.each([
    [{ data: null, error: { message: "x" } }],
    [{ data: null, error: null }],
    [{ data: { claims: {} }, error: null }],
    [{ data: { claims: { sub: "" } }, error: null }],
  ])("is null for %j", async (result) => {
    getClaims.mockResolvedValue(result);
    expect(await getAuthedUser()).toBeNull();
  });
});

describe("requirePageUser", () => {
  it("sends a signed-out visitor to /login", async () => {
    getClaims.mockResolvedValue({ data: null, error: null });
    await expect(requirePageUser()).rejects.toThrow("NEXT_REDIRECT:/login");
  });
  it("returns the person when signed in", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u1", email: "a@b.co" } }, error: null });
    expect(await requirePageUser()).toEqual({ id: "u1", email: "a@b.co" });
  });
});

describe("requireUser", () => {
  it("throws when signed out", async () => {
    getClaims.mockResolvedValue({ data: null, error: null });
    await expect(requireUser()).rejects.toThrow("Not authenticated");
  });
  it("returns the person's own client and id", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u1" } }, error: null });
    const r = await requireUser();
    expect(r.userId).toBe("u1");
    expect(typeof r.supabase.from).toBe("function");
  });
});

describe("getProfile", () => {
  it("is null when signed out and touches no table", async () => {
    getClaims.mockResolvedValue({ data: null, error: null });
    expect(await getProfile()).toBeNull();
    expect(from).not.toHaveBeenCalled();
  });

  it("returns an existing row without creating one", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u1" } }, error: null });
    maybeSingle.mockResolvedValue({ data: { user_id: "u1" } });
    expect(await getProfile()).toEqual({ user_id: "u1" });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("creates the caller's own missing row, leaving a concurrent one alone", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u1" } }, error: null });
    maybeSingle.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: { user_id: "u1" } });
    upsert.mockResolvedValue({ error: null });
    expect(await getProfile()).toEqual({ user_id: "u1" });
    expect(upsert).toHaveBeenCalledWith({ user_id: "u1" }, { onConflict: "user_id", ignoreDuplicates: true });
  });
});
