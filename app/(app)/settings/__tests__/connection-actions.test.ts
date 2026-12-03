import { beforeEach, describe, expect, it, vi } from "vitest";

const ME = "11111111-1111-4111-8111-111111111111";
let signedIn = true;
const person = { who: "the person's own session" };
vi.mock("@/lib/supabase/auth", () => ({
  requireUser: async () => {
    if (!signedIn) throw new Error("Not authenticated");
    return { supabase: person, userId: ME };
  },
}));
const revalidate = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidate(...a) }));
const serviceKey = { who: "the server key" };
const list = vi.fn();
const end = vi.fn();
const endAll = vi.fn();
vi.mock("@/lib/mcp/connections", () => ({
  listConnections: (...a: unknown[]) => list(...a),
  endConnection: (...a: unknown[]) => end(...a),
  endAllConnections: (...a: unknown[]) => endAll(...a),
  serviceForConnections: () => serviceKey,
}));

const { getMyConnections, endMyConnection, endAllMyConnections } = await import("../connection-actions");

beforeEach(() => {
  signedIn = true;
  for (const m of [list, end, endAll, revalidate]) m.mockReset();
});

describe("the three Settings actions for connected AI apps", () => {
  it("a signed-out caller is refused before anything is read or changed", async () => {
    signedIn = false;
    await expect(getMyConnections()).rejects.toThrow("Not authenticated");
    await expect(endMyConnection("x")).rejects.toThrow("Not authenticated");
    await expect(endAllMyConnections()).rejects.toThrow("Not authenticated");
    expect(list).not.toHaveBeenCalled();
    expect(end).not.toHaveBeenCalled();
    expect(endAll).not.toHaveBeenCalled();
  });
  it("list: hands on the person's own session and the id from the session, nothing from the caller", async () => {
    list.mockResolvedValue({ ok: true, connections: [] });
    expect(await getMyConnections()).toEqual({ ok: true, connections: [] });
    expect(list).toHaveBeenCalledWith({ person, service: serviceKey, userId: ME });
  });
  it("end one: the id of the connection is the only thing taken from the caller; the answer comes back and the page is refreshed", async () => {
    end.mockResolvedValue({ ok: true, ended: 1, message: "Ended." });
    const r = await endMyConnection("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1");
    expect(r).toEqual({ ok: true, ended: 1, message: "Ended." });
    expect(end).toHaveBeenCalledWith({ person, service: serviceKey, userId: ME }, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1");
    expect(revalidate).toHaveBeenCalledWith("/settings");
  });
  it("end all: takes no argument at all (a person id cannot be passed in)", async () => {
    endAll.mockResolvedValue({ ok: true, ended: 2, message: "Ended all 2 connections." });
    expect(endAllMyConnections.length).toBe(0);
    await endAllMyConnections();
    expect(endAll).toHaveBeenCalledWith({ person, service: serviceKey, userId: ME });
    expect(revalidate).toHaveBeenCalledWith("/settings");
  });
  it("a failure is passed on as it is (the screen must be able to say it did not work)", async () => {
    end.mockResolvedValue({ ok: false, ended: 0, message: "That didn't work." });
    expect(await endMyConnection("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1")).toMatchObject({ ok: false });
  });
});
