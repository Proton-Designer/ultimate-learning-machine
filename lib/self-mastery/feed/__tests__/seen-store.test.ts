// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { loadSeen } from "../seen-store";

const client = (result: unknown) => {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "range"]) q[m] = () => q;
  q.then = (ok: (r: unknown) => unknown) => Promise.resolve(result).then(ok);
  return { from: () => q } as never;
};

describe("reading which ideas were moved on from", () => {
  it("gives each idea its time", async () => {
    const out = await loadSeen(client({ data: [{ lesson_id: "a", seen_at: "2026-12-01T00:00:00Z" }], error: null }), "me");
    expect([out.available, out.seen.get("a")]).toEqual([true, "2026-12-01T00:00:00Z"]);
  });
  it("without the table, or when it can't be read, the feed does without and does not fail", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await loadSeen(client({ data: null, error: { code: "PGRST205" } }), "me")).available).toBe(false);
    expect((await loadSeen(client({ data: null, error: { code: "57014" } }), "me")).available).toBe(false);
    expect((await loadSeen({ from: () => { throw new Error("x"); } } as never, "me")).available).toBe(false);
  });
});
