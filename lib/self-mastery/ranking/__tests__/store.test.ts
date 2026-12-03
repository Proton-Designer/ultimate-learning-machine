// @vitest-environment node
import { describe, expect, it } from "vitest";
import { claimRanking, loadAllRankings, loadBookRanking, saveRanking } from "../store";

type Result = { data: unknown; error: unknown };
function fake(answers: Record<string, Result[]>, rpc: Result = { data: null, error: null }) {
  const calls: [string, string, unknown[]][] = [];
  const client = {
    from(table: string) {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "not", "order", "range"]) b[m] = (...a: unknown[]) => (calls.push([table, m, a]), b);
      const next = () => answers[table]!.shift()!;
      b.maybeSingle = async () => next();
      b.then = (ok: (r: Result) => unknown) => Promise.resolve(next()).then(ok);
      return b;
    },
    rpc: async (name: string, args: unknown) => (calls.push(["rpc", name, [args]]), rpc),
  };
  return { client: client as never, calls };
}
const rows = (n: number, of: (i: number) => unknown): Result => ({ data: Array.from({ length: n }, (_, i) => of(i)), error: null });
const asksOwn = (calls: [string, string, unknown[]][], table: string) => calls.some(([t, m, a]) => t === table && m === "eq" && a[0] === "user_id" && a[1] === "u1");

describe("one book's ranking", () => {
  it("without the database file it is not set up", async () => {
    const f = fake({ book_rankings: [{ data: null, error: { code: "PGRST205" } }] });
    await expect(loadBookRanking(f.client, "u1", "b1")).resolves.toEqual({ available: false });
  });
  it("a failed read is thrown, never not ranked", async () => {
    await expect(loadBookRanking(fake({ book_rankings: [{ data: null, error: { code: "x", message: "down" } }] }).client, "u1", "b1")).rejects.toBeTruthy();
    await expect(loadBookRanking(fake({ book_rankings: [{ data: { ranked_at: "2026-12-03T00:00:00Z", ideas: 1, lowered: 0 }, error: null }], lesson_importance: [{ data: null, error: { message: "down" } }] }).client, "u1", "b1")).rejects.toBeTruthy();
  });
  it("a claim without a saved ranking shows no group", async () => {
    const f = fake({ book_rankings: [{ data: { ranked_at: null, ideas: 0, lowered: 0 }, error: null }] });
    await expect(loadBookRanking(f.client, "u1", "b1")).resolves.toEqual({ available: true, rankedAt: null, ideas: 0, lowered: 0, byLesson: new Map() });
    expect(asksOwn(f.calls, "book_rankings")).toBe(true);
  });
  it("reads every page of the person's own groups of that book", async () => {
    const f = fake({ book_rankings: [{ data: { ranked_at: "t", ideas: 1001, lowered: 2 }, error: null }], lesson_importance: [rows(1000, (i) => ({ lesson_id: `a${i}`, tier: "nice", reason: "r" })), rows(1, () => ({ lesson_id: "last", tier: "core", reason: "why" }))] });
    const out = await loadBookRanking(f.client, "u1", "b1");
    if (!out.available) throw new Error("unavailable");
    expect(out.byLesson.size).toBe(1001);
    expect(out.byLesson.get("last")).toEqual({ tier: "core", reason: "why" });
    expect(asksOwn(f.calls, "lesson_importance")).toBe(true);
    expect(f.calls.some(([t, m, a]) => t === "lesson_importance" && m === "eq" && a[0] === "book_id" && a[1] === "b1")).toBe(true);
  });
});

describe("all rankings", () => {
  it("none without the database file; a failed read is thrown", async () => {
    await expect(loadAllRankings(fake({ book_rankings: [{ data: null, error: { code: "42P01" } }] }).client, "u1")).resolves.toEqual({ books: new Set(), tiers: new Map() });
    await expect(loadAllRankings(fake({ book_rankings: [{ data: null, error: { message: "down" } }] }).client, "u1")).rejects.toBeTruthy();
    await expect(loadAllRankings(fake({ book_rankings: [rows(1, () => ({ book_id: "b1" }))], lesson_importance: [{ data: null, error: { message: "down" } }] }).client, "u1")).rejects.toBeTruthy();
  });
  it("only saved rankings of the person count", async () => {
    const f = fake({ book_rankings: [rows(1, () => ({ book_id: "b1" }))], lesson_importance: [rows(2, (i) => ({ lesson_id: `l${i}`, tier: i ? "core" : "useful" }))] });
    await expect(loadAllRankings(f.client, "u1")).resolves.toEqual({ books: new Set(["b1"]), tiers: new Map([["l0", "useful"], ["l1", "core"]]) });
    expect(f.calls.some(([t, m, a]) => t === "book_rankings" && m === "not" && a[0] === "ranked_at")).toBe(true);
    expect(asksOwn(f.calls, "book_rankings") && asksOwn(f.calls, "lesson_importance")).toBe(true);
  });
});

describe("the three database functions", () => {
  it("a missing function is not set up; an unavailable book is said; anything else is thrown", async () => {
    await expect(claimRanking(fake({}, { data: null, error: { code: "PGRST202", message: "no function" } }).client, "b", "c")).resolves.toBe("not_set_up");
    await expect(claimRanking(fake({}, { data: null, error: { code: "P0001", message: "claim_ranking: book not available" } }).client, "b", "c")).resolves.toBe("no_book");
    await expect(claimRanking(fake({}, { data: null, error: { code: "x", message: "down" } }).client, "b", "c")).rejects.toBeTruthy();
    await expect(saveRanking(fake({}, { data: null, error: { code: "x", message: "save_ranking: book not available" } }).client, "b", "c", [], 0)).resolves.toBe("no_book");
    await expect(saveRanking(fake({}, { data: null, error: { code: "x", message: "down" } }).client, "b", "c", [], 0)).rejects.toBeTruthy();
  });
});
