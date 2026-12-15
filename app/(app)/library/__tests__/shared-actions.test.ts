// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const rpc = vi.fn();
const getXp = vi.fn();
const revalidatePath = vi.fn();
const pushActivity = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser(), getProfile: async () => ({ timezone: "Europe/Paris" }) }));
vi.mock("@/lib/groups/push", () => ({ pushActivity: (...a: unknown[]) => pushActivity(...a) }));
vi.mock("@/lib/self-mastery/xp/get-xp", () => ({ getXp: () => getXp() }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
import { changeGroupCode, joinGroup, leaveGroup, makeGroup, pushMyActivity, removeMember, shareBook, showMyPoints, showMyReading, stopSharingBook } from "../shared/actions";

const G = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const X = "bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb";
const all = [() => makeGroup("G", "Me"), () => joinGroup("CODE", "Me"), () => leaveGroup(G), () => changeGroupCode(G), () => removeMember(G, X), () => showMyPoints(G, true), () => shareBook(G, X), () => stopSharingBook(G, X), () => showMyReading(G, true)];

beforeEach(() => {
  vi.resetAllMocks();
  requireUser.mockResolvedValue({ supabase: { rpc }, userId: "me" });
  rpc.mockResolvedValue({ data: G, error: null });
  getXp.mockResolvedValue({ total: 40, week: 4 });
  pushActivity.mockResolvedValue("pushed");
});

describe("shared library actions", () => {
  it("signed out: nothing is called", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    for (const act of all) await expect(act()).rejects.toThrow("Not authenticated");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("each calls its own function, never with the person's own id, and refreshes the page", async () => {
    for (const act of all) expect(await act()).toEqual({ ok: true });
    expect(rpc.mock.calls).toEqual([
      ["make_group", { p_name: "G", p_shown_name: "Me" }],
      ["join_group", { p_code: "CODE", p_shown_name: "Me" }],
      ["leave_group", { p_group: G }],
      ["change_group_code", { p_group: G }],
      ["remove_group_member", { p_group: G, p_user: X }],
      ["set_group_points", { p_group: G, p_show: true, p_points: 40, p_points_week: 4 }],
      ["share_group_book", { p_group: G, p_book: X }],
      ["unshare_group_book", { p_group: G, p_book: X }],
      ["set_group_reading", { p_group: G, p_show: true }],
    ]);
    expect(revalidatePath).toHaveBeenCalledTimes(9);
  });
  it("hiding points reads none and sends none; points that couldn't be read are not sent", async () => {
    await showMyPoints(G, false);
    expect(getXp).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenLastCalledWith("set_group_points", { p_group: G, p_show: false, p_points: 0, p_points_week: 0 });
    rpc.mockClear();
    getXp.mockRejectedValue(new Error("down"));
    expect(await showMyPoints(G, true)).toEqual({ ok: false, why: "failed" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("what is not an id, a name or a yes/no goes nowhere", async () => {
    const bad = [makeGroup(" ", "Me"), makeGroup("G", "x".repeat(41)), joinGroup("", "Me"), leaveGroup("x"), changeGroupCode("x"), removeMember(G, "x"), showMyPoints(G, "yes" as never), shareBook("x", X), stopSharingBook(G, "x"), showMyReading("x", true), showMyReading(G, 1 as never)];
    for (const r of await Promise.all(bad)) expect(r).toEqual({ ok: false, why: "failed" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("a refusal is said and refreshes nothing; a wrong code is its own answer", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "groups: group is full" } });
    expect(await joinGroup("CODE", "Me")).toEqual({ ok: false, why: "full" });
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "groups: not allowed" } });
    expect(await removeMember(G, X)).toEqual({ ok: false, why: "not_allowed" });
    rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "secret inside words" } });
    expect(await leaveGroup(G)).toEqual({ ok: false, why: "failed" });
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await joinGroup("CODE", "Me")).toEqual({ ok: false, why: "no_such_code" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
  it("turning points or reading on sends the person's own numbers at once, with their time zone and no gap; turning off sends none", async () => {
    await showMyPoints(G, true);
    await showMyReading(G, true);
    expect(pushActivity.mock.calls.map((c) => c.slice(1))).toEqual([
      ["me", "Europe/Paris", 0],
      ["me", "Europe/Paris", 0],
    ]);
    pushActivity.mockClear();
    await showMyPoints(G, false);
    await showMyReading(G, false);
    expect(pushActivity).not.toHaveBeenCalled();
  });
  it("a send that fails right after turning on doesn't make the switch fail", async () => {
    pushActivity.mockRejectedValue(new Error("down"));
    expect(await showMyReading(G, true)).toEqual({ ok: true });
    expect(await showMyPoints(G, true)).toEqual({ ok: true });
  });
  it("showMyReading before the database file is applied says it failed, and refreshes nothing", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    expect(await showMyReading(G, true)).toEqual({ ok: false, why: "failed" });
    expect(pushActivity).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("pushMyActivity", () => {
  it("sends with the server's own gap, never refreshes a page, says whether it sent", async () => {
    expect(await pushMyActivity()).toEqual({ ok: true, pushed: true });
    expect(pushActivity).toHaveBeenCalledWith(expect.anything(), "me", "Europe/Paris", 5 * 60_000);
    pushActivity.mockResolvedValue("off");
    expect(await pushMyActivity()).toEqual({ ok: true, pushed: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
  it("never throws for a signed-in person, whatever fails", async () => {
    pushActivity.mockRejectedValue(new Error("db down"));
    expect(await pushMyActivity()).toEqual({ ok: false, pushed: false });
  });
});
