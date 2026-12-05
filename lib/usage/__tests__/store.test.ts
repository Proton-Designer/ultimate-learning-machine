// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { FEATURES } from "../features";
import { countOpen, loadOpened } from "../store";

const NOW = new Date("2026-12-03T03:00:00Z");

describe("counting an opened feature", () => {
  it("counts under the person's own date, and only a feature on the list", async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null });
    expect(await countOpen({ rpc } as never, "America/Chicago", { feature: "feed" }, NOW)).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("count_feature_open", { p_feature: "feed", p_day: "2026-12-02" });
    for (const body of [{ feature: "a secret page" }, {}, null, "feed"]) expect(await countOpen({ rpc } as never, "UTC", body, NOW)).toMatchObject({ ok: false, bad: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    rpc.mockResolvedValue({ error: { code: "PGRST202" } });
    expect(await countOpen({ rpc } as never, "UTC", { feature: "feed" }, NOW)).toMatchObject({ ok: false, bad: false });
  });
  it("the database's list (as the newest file that sets it leaves it) is the app's list", () => {
    const dir = "supabase/migrations";
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const lists = files.flatMap((f) => [...readFileSync(`${dir}/${f}`, "utf8").matchAll(/feature_opens_feature check \(feature in \(([^)]*)\)\)/g)].map((m) => m[1]!));
    const list = lists.at(-1)!;
    expect(list.split(",").map((s) => s.trim().replace(/'/g, "")).sort()).toEqual(Object.keys(FEATURES).sort());
  });
});

describe("what was opened in 14 days", () => {
  const client = (result: unknown, seen: unknown[][] = []) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "order", "limit"]) q[m] = (...a: unknown[]) => (seen.push([m, ...a]), q);
    q.then = (ok: (r: unknown) => unknown) => Promise.resolve(result).then(ok);
    return { from: () => q } as never;
  };
  it("asks for the person's own rows from 13 days back, and adds them up per feature, most opened first", async () => {
    const asked: unknown[][] = [];
    const rows = [{ feature: "feed", day: "2026-11-30", opens: 2 }, { feature: "library", day: "2026-12-01", opens: 9 }, { feature: "feed", day: "2026-12-02", opens: 3 }, { feature: "gone", day: "2026-12-02", opens: 99 }];
    expect(await loadOpened(client({ data: rows, error: null }, asked), "me", "America/Chicago", NOW)).toEqual({
      status: "ok",
      rows: [
        { feature: "library", label: "Library", opens: 9, days: 1, last: "2026-12-01" },
        { feature: "feed", label: "Feed", opens: 5, days: 2, last: "2026-12-02" },
      ],
    });
    expect(asked).toContainEqual(["eq", "user_id", "me"]);
    expect(asked).toContainEqual(["gte", "day", "2026-11-19"]);
  });
  it("a missing table and a failed read are told apart; neither is shown as nothing opened", async () => {
    expect(await loadOpened(client({ data: null, error: { code: "PGRST205" } }), "me", "UTC", NOW)).toEqual({ status: "not_set_up" });
    expect(await loadOpened(client({ data: null, error: { code: "57014" } }), "me", "UTC", NOW)).toEqual({ status: "failed" });
  });
});
