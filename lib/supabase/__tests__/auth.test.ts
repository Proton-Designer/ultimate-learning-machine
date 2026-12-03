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

import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { UNAVAILABLE_DIGEST } from "../availability";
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

describe("the service is down (P9): never a person, never a sign-in redirect", () => {
  const down = () => getClaims.mockResolvedValue({ data: null, error: new AuthRetryableFetchError("fetch failed", 0) });
  beforeEach(() => {
    redirectMock.mockClear();
  });

  it("getAuthedUser throws the 'can't be reached' error (it must not answer 'signed out', and must not hand back a person)", async () => {
    down();
    await expect(getAuthedUser()).rejects.toMatchObject({ digest: UNAVAILABLE_DIGEST });
  });

  it("getAuthedUser throws for a 500 from the auth service and for a thrown network failure", async () => {
    getClaims.mockResolvedValue({ data: null, error: new AuthApiError("db down", 500, "unexpected_failure") });
    await expect(getAuthedUser()).rejects.toMatchObject({ digest: UNAVAILABLE_DIGEST });
    getClaims.mockImplementation(() => {
      throw new TypeError("fetch failed");
    });
    await expect(getAuthedUser()).rejects.toMatchObject({ digest: UNAVAILABLE_DIGEST });
  });

  it("requirePageUser does NOT redirect to /login (the person is not signed out)", async () => {
    down();
    await expect(requirePageUser()).rejects.toMatchObject({ digest: UNAVAILABLE_DIGEST });
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("requireUser throws the same error, and hands out no client", async () => {
    down();
    await expect(requireUser()).rejects.toMatchObject({ digest: UNAVAILABLE_DIGEST });
  });

  it("getProfile reads no table while the service is down", async () => {
    down();
    await expect(getProfile()).rejects.toMatchObject({ digest: UNAVAILABLE_DIGEST });
    expect(from).not.toHaveBeenCalled();
  });

  it("an invalid or expired session is still just 'signed out' (null, then /login)", async () => {
    getClaims.mockResolvedValue({ data: null, error: new AuthApiError("expired", 401, "session_expired") });
    expect(await getAuthedUser()).toBeNull();
    await expect(requirePageUser()).rejects.toThrow("NEXT_REDIRECT:/login");
    await expect(requireUser()).rejects.toThrow("Not authenticated");
  });
});

describe("the database is down but the token still checks out (production keys verify locally) (P9)", () => {
  beforeEach(() => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "u1" } }, error: null });
  });

  it.each([
    ["a network failure (status 0)", { data: null, error: { message: "TypeError: fetch failed", code: "" }, status: 0 }],
    ["the database refusing connections (503)", { data: null, error: { message: "no connection", code: "PGRST000" }, status: 503 }],
    ["a 500", { data: null, error: { message: "boom", code: "XX000" }, status: 500 }],
  ])("getProfile throws the 'can't be reached' error for %s (the page can then say so, instead of showing an empty app)", async (_n, result) => {
    maybeSingle.mockResolvedValue(result);
    await expect(getProfile()).rejects.toMatchObject({ digest: UNAVAILABLE_DIGEST });
    expect(upsert).not.toHaveBeenCalled(); // and it does not go on to write
  });

  it("a refusal that is not an outage (the row is simply not visible, status 4xx) is not called an outage", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: "permission denied", code: "42501" }, status: 403 });
    upsert.mockResolvedValue({ error: null });
    await expect(getProfile()).resolves.toBeNull();
  });
});
