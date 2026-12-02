import { describe, expect, it, vi } from "vitest";
import { ABANDONED_AFTER_MS, ABANDON_LIMIT, sweepAbandonedUploads } from "../abandoned-uploads";

const U = "11111111-1111-4111-8111-111111111111";
const B1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NOW = new Date("2026-12-02T12:00:00Z");

function makeSupabase(opts: { books?: { id: string; user_id: string }[]; removeError?: string; queueError?: boolean; selectThrows?: boolean } = {}) {
  const log: { table: string; op: string; arg?: unknown; filters: Record<string, unknown> }[] = [];
  const remove = vi.fn(async (_paths: string[]) => ({ data: null, error: opts.removeError ? { message: opts.removeError } : null }));
  const from = (table: string) => {
    const entry = { table, op: "select", arg: undefined as unknown, filters: {} as Record<string, unknown> };
    log.push(entry);
    const c: Record<string, unknown> = {};
    for (const m of ["select", "order", "limit"]) c[m] = vi.fn(() => c);
    c.eq = vi.fn((k: string, v: unknown) => ((entry.filters[k] = v), c));
    c.lt = vi.fn((k: string, v: unknown) => ((entry.filters[`lt:${k}`] = v), c));
    c.returns = vi.fn(async () => {
      if (opts.selectThrows) throw new Error("boom");
      return { data: opts.books ?? [], error: null };
    });
    c.insert = vi.fn(async (rows: unknown) => {
      entry.op = "insert";
      entry.arg = rows;
      return { error: opts.queueError ? { message: "x" } : null };
    });
    c.delete = vi.fn(() => ((entry.op = "delete"), c));
    c.then = (resolve: (v: unknown) => void) => resolve({ error: null });
    return c;
  };
  return { log, remove, supabase: { from, storage: { from: () => ({ remove }) } } as never };
}

describe("sweepAbandonedUploads", () => {
  it("only looks at books still 'uploading' for over an hour", async () => {
    const { log, supabase } = makeSupabase();
    await sweepAbandonedUploads(supabase, NOW);
    expect(log[0]!.filters).toMatchObject({ status: "uploading", "lt:created_at": new Date(NOW.getTime() - ABANDONED_AFTER_MS).toISOString() });
  });

  it("removes the file under every extension it could have, inside the owner's folder only, then the row (only while still 'uploading')", async () => {
    const { log, remove, supabase } = makeSupabase({ books: [{ id: B1, user_id: U }] });
    const r = await sweepAbandonedUploads(supabase, NOW);
    expect(remove).toHaveBeenCalledWith(["pdf", "epub", "txt", "md"].map((e) => `${U}/${B1}.${e}`));
    const del = log.find((l) => l.table === "books" && l.op === "delete")!;
    expect(del.filters).toEqual({ id: B1, status: "uploading" });
    expect(r).toEqual({ removed: 1, queuedForCleanup: 0 });
  });

  it("when the file cannot be removed, queues its paths for the clean-up drain and still removes the row", async () => {
    const { log, supabase } = makeSupabase({ books: [{ id: B1, user_id: U }], removeError: "storage is down" });
    const r = await sweepAbandonedUploads(supabase, NOW);
    const queued = log.find((l) => l.table === "pending_storage_deletions")!;
    expect(queued.arg).toHaveLength(4);
    expect(queued.arg).toEqual(expect.arrayContaining([expect.objectContaining({ storage_path: `${U}/${B1}.pdf`, user_id: U, last_error: "storage is down" })]));
    expect(log.some((l) => l.table === "books" && l.op === "delete")).toBe(true);
    expect(r).toEqual({ removed: 1, queuedForCleanup: 4 });
  });

  it("keeps the row (so the next run tries again) when the file could be neither removed nor queued", async () => {
    const { log, supabase } = makeSupabase({ books: [{ id: B1, user_id: U }], removeError: "down", queueError: true });
    const r = await sweepAbandonedUploads(supabase, NOW);
    expect(log.some((l) => l.table === "books" && l.op === "delete")).toBe(false);
    expect(r).toEqual({ removed: 0, queuedForCleanup: 0 });
  });

  it("handles several books, and asks for at most ABANDON_LIMIT", async () => {
    const { supabase, remove } = makeSupabase({ books: [{ id: B1, user_id: U }, { id: B2, user_id: U }] });
    const r = await sweepAbandonedUploads(supabase, NOW);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(r.removed).toBe(2);
    expect(ABANDON_LIMIT).toBe(25);
  });

  it("never throws: a failing read costs the caller nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { supabase } = makeSupabase({ selectThrows: true });
    await expect(sweepAbandonedUploads(supabase, NOW)).resolves.toEqual({ removed: 0, queuedForCleanup: 0 });
  });
});
