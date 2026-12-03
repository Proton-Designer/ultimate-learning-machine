// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { isTableMissing, loadAbout, loadExamples, removeExample, saveAbout, saveExample } from "../store";

function fakeClient(result: (call: number) => { data?: unknown; error: unknown }) {
  const calls: [string, unknown[]][] = [];
  let n = 0;
  const builder: Record<string, unknown> = {};
  for (const name of ["select", "eq", "in", "maybeSingle", "upsert", "delete"]) {
    builder[name] = (...args: unknown[]) => {
      calls.push([name, args]);
      return builder;
    };
  }
  builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result(n++)).then(resolve);
  const from = vi.fn((_table: string) => builder);
  return { client: { from } as never, calls, from };
}
const args = (calls: [string, unknown[]][], name: string) => calls.find(([n]) => n === name)![1];
const ok = () => ({ data: null, error: null });

describe("About you", () => {
  it("reads only the person's own; nothing saved reads as empty fields", async () => {
    const { client, calls, from } = fakeClient(ok);
    expect(await loadAbout(client, "user-1")).toEqual({ available: true, about: { role: "", businesses: "", goals: "" } });
    expect(from).toHaveBeenCalledWith("user_context");
    expect(calls).toContainEqual(["eq", ["user_id", "user-1"]]);
  });
  it("saves one own row", async () => {
    const { client, calls } = fakeClient(ok);
    await saveAbout(client, "user-1", { role: "r", businesses: "", goals: "g" });
    const [row, options] = args(calls, "upsert") as [Record<string, unknown>, unknown];
    expect(row).toMatchObject({ user_id: "user-1", role: "r", businesses: "", goals: "g" });
    expect(options).toEqual({ onConflict: "user_id" });
  });
  it("saving it all empty removes the own row, and only that", async () => {
    const { client, calls } = fakeClient(ok);
    await saveAbout(client, "user-1", { role: "", businesses: " ", goals: "" });
    expect(calls.map(([n]) => n)).toEqual(["delete", "eq"]);
    expect(args(calls, "eq")).toEqual(["user_id", "user-1"]);
  });
});

describe("saved examples", () => {
  it("reads the person's own for the lessons asked, 200 at a time", async () => {
    const ids = Array.from({ length: 201 }, (_, i) => `l${i}`);
    const { client, calls } = fakeClient((n) => ({ data: [{ lesson_id: `l${n}`, example: `e${n}` }], error: null }));
    const out = await loadExamples(client, "user-1", ids);
    expect([...out.examples]).toEqual([["l0", "e0"], ["l1", "e1"]]);
    expect(calls.filter(([n]) => n === "in").map(([, a]) => (a[1] as string[]).length)).toEqual([200, 1]);
    expect(calls.filter(([n, a]) => n === "eq" && a[0] === "user_id" && a[1] === "user-1")).toHaveLength(2);
  });
  it("writes and removes only the person's own", async () => {
    const saved = fakeClient(ok);
    await saveExample(saved.client, "user-1", "lesson-1", "text");
    const [row, options] = args(saved.calls, "upsert") as [Record<string, unknown>, unknown];
    expect(row).toMatchObject({ user_id: "user-1", lesson_id: "lesson-1", example: "text" });
    expect(options).toEqual({ onConflict: "user_id,lesson_id" });
    const removed = fakeClient(ok);
    await removeExample(removed.client, "user-1", "lesson-1");
    expect(removed.calls).toEqual([["delete", []], ["eq", ["user_id", "user-1"]], ["eq", ["lesson_id", "lesson-1"]]]);
  });
});

describe("the database file is not applied yet", () => {
  it("both reads say not available", async () => {
    for (const code of ["42P01", "PGRST205"]) {
      expect(await loadAbout(fakeClient(() => ({ data: null, error: { code } })).client, "u")).toEqual({ available: false });
      expect(await loadExamples(fakeClient(() => ({ data: null, error: { code } })).client, "u", ["l"])).toEqual({ available: false, examples: new Map() });
    }
    expect(isTableMissing({ code: "42501" })).toBe(false);
  });
  it("any other error is thrown, on every call", async () => {
    const broken = () => fakeClient(() => ({ data: null, error: Object.assign(new Error("boom"), { code: "XX000" }) })).client;
    await expect(loadAbout(broken(), "u")).rejects.toThrow("boom");
    await expect(loadExamples(broken(), "u", ["l"])).rejects.toThrow("boom");
    await expect(saveAbout(broken(), "u", { role: "r", businesses: "", goals: "" })).rejects.toThrow("boom");
    await expect(saveExample(broken(), "u", "l", "e")).rejects.toThrow("boom");
    await expect(removeExample(broken(), "u", "l")).rejects.toThrow("boom");
  });
});
