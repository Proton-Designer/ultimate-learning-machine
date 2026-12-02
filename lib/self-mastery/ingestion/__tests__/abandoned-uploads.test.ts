import { describe, expect, it, vi } from "vitest";
import { ABANDON_LIMIT, sweepAbandonedUploads } from "../abandoned-uploads";

const U = "11111111-1111-4111-8111-111111111111";
const B1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NOW = new Date("2026-12-02T12:00:00Z");
/** Older than any cut-off here: a book with no creation time given counts as long abandoned. */
const OLD = "2026-12-02T08:00:00.000Z";

type FakeBook = { id: string; user_id: string; status?: string; created_at?: string };

function makeSupabase(opts: { books?: FakeBook[]; removeError?: string; queueError?: boolean; selectThrows?: boolean } = {}) {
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
      // The fake database APPLIES the filters the sweep sends (status and creation time), like a real one, so the cut-off matters.
      const status = entry.filters.status;
      const before = entry.filters["lt:created_at"] as string | undefined;
      const rows = (opts.books ?? [])
        .filter((b) => (status === undefined ? true : (b.status ?? "uploading") === status))
        .filter((b) => (before === undefined ? true : (b.created_at ?? OLD) < before))
        .map(({ id, user_id }) => ({ id, user_id }));
      return { data: rows, error: null };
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
  it("the limit is one hour, in literal times: a book created 59 minutes ago is kept, one created 61 minutes ago is removed", async () => {
    const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();
    const { remove, supabase } = makeSupabase({
      books: [
        { id: B1, user_id: U, created_at: at(59) },
        { id: B2, user_id: U, created_at: at(61) },
      ],
    });
    const r = await sweepAbandonedUploads(supabase, NOW);
    expect(r).toEqual({ removed: 1, queuedForCleanup: 0 });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(["pdf", "epub", "txt", "md"].map((e) => `${U}/${B2}.${e}`)); // only the 61-minute-old book's files
  });

  it("a book that is no longer 'uploading' is never listed, however old", async () => {
    const { remove, supabase } = makeSupabase({ books: [{ id: B1, user_id: U, status: "processing", created_at: "2020-01-01T00:00:00.000Z" }] });
    expect(await sweepAbandonedUploads(supabase, NOW)).toEqual({ removed: 0, queuedForCleanup: 0 });
    expect(remove).not.toHaveBeenCalled();
  });

  it("only looks at books still 'uploading' for over an hour", async () => {
    const { log, supabase } = makeSupabase();
    await sweepAbandonedUploads(supabase, NOW);
    expect(log[0]!.filters).toMatchObject({ status: "uploading", "lt:created_at": "2026-12-02T11:00:00.000Z" });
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
