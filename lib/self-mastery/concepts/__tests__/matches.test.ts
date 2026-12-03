// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { isTableMissing, loadVerdicts, saveAiVerdicts, savePersonSplit } from "../matches";
import { pairKey } from "../verdicts";

function fakeClient(result: (call: number) => { data?: unknown; error: unknown }) {
  const calls: [string, unknown[]][] = [];
  let n = 0;
  const builder: Record<string, unknown> = {};
  for (const name of ["select", "eq", "order", "range", "upsert"]) {
    builder[name] = (...args: unknown[]) => {
      calls.push([name, args]);
      return builder;
    };
  }
  builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result(n++)).then(resolve);
  const from = vi.fn(() => builder);
  return { client: { from } as never, calls, from };
}
const args = (calls: [string, unknown[]][], name: string) => calls.find(([n]) => n === name)![1];

describe("reading saved answers", () => {
  it("only the person's own, keyed whichever way round, page by page", async () => {
    const page = Array.from({ length: 500 }, (_, i) => ({ lesson_a: `a${i}`, lesson_b: `b${i}`, same: true, decided_by: "ai" }));
    const { client, calls } = fakeClient((n) => ({ data: n === 0 ? page : [{ lesson_a: "x", lesson_b: "y", same: false, decided_by: "person" }], error: null }));
    const out = await loadVerdicts(client, "user-1");
    expect(calls).toContainEqual(["eq", ["user_id", "user-1"]]);
    expect(out.available).toBe(true);
    expect(out.verdicts.size).toBe(501);
    expect(out.verdicts.get(pairKey("y", "x"))).toEqual({ same: false, by: "person" });
  });
  it("the table not in the database yet: not available, no error", async () => {
    for (const code of ["42P01", "PGRST205"]) {
      const { client } = fakeClient(() => ({ data: null, error: { code } }));
      expect(await loadVerdicts(client, "u")).toEqual({ available: false, verdicts: new Map() });
    }
    expect(isTableMissing({ code: "42501" })).toBe(false);
    expect(isTableMissing(null)).toBe(false);
  });
  it("any other database error is thrown", async () => {
    const { client } = fakeClient(() => ({ data: null, error: Object.assign(new Error("boom"), { code: "XX000" }) }));
    await expect(loadVerdicts(client, "u")).rejects.toThrow("boom");
  });
});

describe("saving answers", () => {
  it("the AI's answers: own rows, pair ordered, never over an existing answer", async () => {
    const { client, calls } = fakeClient(() => ({ error: null }));
    await saveAiVerdicts(client, "u", null, [{ a: "b", b: "a", same: true }]);
    const [rows, options] = args(calls, "upsert") as [unknown, unknown];
    expect(rows).toEqual([{ user_id: "u", lesson_a: "a", lesson_b: "b", same: true, decided_by: "ai", model: null }]);
    expect(options).toEqual({ onConflict: "user_id,lesson_a,lesson_b", ignoreDuplicates: true });
  });
  it("the person's 'not the same': a no by the person that replaces any answer", async () => {
    const { client, calls } = fakeClient(() => ({ error: null }));
    await savePersonSplit(client, "u", [["d", "c"]]);
    const [rows, options] = args(calls, "upsert") as [Record<string, unknown>[], unknown];
    expect(rows[0]).toMatchObject({ user_id: "u", lesson_a: "c", lesson_b: "d", same: false, decided_by: "person" });
    expect(typeof rows[0]!.decided_at).toBe("string");
    expect(options).toEqual({ onConflict: "user_id,lesson_a,lesson_b" });
  });
  it("nothing to save asks nothing; a refusal is thrown", async () => {
    const quiet = fakeClient(() => ({ error: null }));
    await saveAiVerdicts(quiet.client, "u", null, []);
    await savePersonSplit(quiet.client, "u", []);
    expect(quiet.from).not.toHaveBeenCalled();
    const bad = fakeClient(() => ({ error: new Error("refused") }));
    await expect(saveAiVerdicts(bad.client, "u", null, [{ a: "a", b: "b", same: true }])).rejects.toThrow("refused");
    await expect(savePersonSplit(bad.client, "u", [["a", "b"]])).rejects.toThrow("refused");
  });
});
