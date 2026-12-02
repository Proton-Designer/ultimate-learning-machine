import { describe, it, expect, vi, afterEach } from "vitest";
import { failBook } from "../fail-book";
import { sweepStuckBooks, FAILED_JOB_GRACE_MS, FAILED_JOB_BOOK_MESSAGE } from "../stuck-sweep";

/**
 * failBook writes the job, then the book. These tests stop or break the second write and prove what is left behind, and that the
 * cleanup (stuck-sweep.ts) then fixes it. The tables are in-memory rows; `bookWrite` decides what each book update does.
 */
type Row = Record<string, unknown>;
type BookWrite = "ok" | "error" | "throw";

function db(opts: { jobWriteError?: string; bookWrites?: BookWrite[] } = {}) {
  const books: Row[] = [{ id: "b1", status: "processing", error_message: null, created_at: "2026-10-25T00:00:00.000Z" }];
  const jobs: Row[] = [{ id: "j1", book_id: "b1", stage: "extracting_lessons", last_error: null, updated_at: "2026-10-25T00:00:00.000Z" }];
  const log: string[] = [];
  const queue = [...(opts.bookWrites ?? [])];
  const from = (table: string) => {
    const rows = table === "books" ? books : jobs;
    let patch: Row | null = null;
    let embedBooks = false;
    let limit: number | null = null;
    const filters: ((r: Row) => boolean)[] = [];
    const c: Record<string, unknown> = {};
    c.update = (p: Row) => ((patch = p), c);
    // select("book_id, books!inner(status)"): an inner join on the job's book, filterable as eq("books.status", ...)
    c.select = (cols?: string) => ((embedBooks = typeof cols === "string" && cols.includes("books!inner")), c);
    c.returns = () => c;
    c.eq = (col: string, v: unknown) => (filters.push((r) => (col === "books.status" ? (r.books as { status?: unknown } | undefined)?.status : r[col]) === v), c);
    c.in = (col: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[col])), c);
    c.lt = (col: string, v: string) => (filters.push((r) => String(r[col]) < v), c);
    c.is = (col: string, v: unknown) => (filters.push((r) => (r[col] ?? null) === v), c);
    c.not = (col: string, _op: string, v: string) => {
      const set = v.replace(/[()]/g, "").split(",");
      filters.push((r) => !set.includes(String(r[col])));
      return c;
    };
    c.or = () => c; // the stalled-job query: no job here is old enough to matter
    c.order = () => c;
    c.limit = (n: number) => ((limit = n), c);
    c.then = (resolve: (v: unknown) => void, reject: (e: unknown) => void) => {
      const source = embedBooks ? rows.flatMap((r) => { const b = books.find((x) => x.id === r.book_id); return b ? [{ ...r, books: { status: b.status } }] : []; }) : rows;
      const matched = source.filter((r) => filters.every((f) => f(r)));
      const hit = limit === null ? matched : matched.slice(0, limit);
      if (!patch) return resolve({ data: hit, error: null });
      if (table === "ingestion_jobs") {
        log.push("job");
        if (opts.jobWriteError) return resolve({ data: null, error: { message: opts.jobWriteError } });
      } else {
        log.push("book");
        const what = queue.shift() ?? "ok";
        if (what === "throw") return reject(new Error("the app stopped"));
        if (what === "error") return resolve({ data: null, error: { message: "database hiccup" } });
      }
      hit.forEach((r) => Object.assign(rows.find((x) => x.id === r.id) ?? r, patch));
      resolve({ data: hit, error: null });
    };
    return c;
  };
  return { supabase: { from } as never, books, jobs, log };
}

const params = { jobId: "j1", bookId: "b1", jobErrorMessage: "extracting_lessons: exhausted 3 attempts", bookErrorMessage: "Something went wrong. Try again." };
const LATER = new Date(Date.parse("2026-10-25T00:00:00.000Z") + 24 * 3600 * 1000 + FAILED_JOB_GRACE_MS);

afterEach(() => vi.restoreAllMocks());

describe("failBook", () => {
  it("fails the job first, then the book, with the specific message", async () => {
    const { supabase, books, jobs, log } = db();
    expect(await failBook(supabase, params)).toEqual({ ok: true, bookMarked: true });
    expect(log).toEqual(["job", "book"]);
    expect(jobs[0]).toMatchObject({ stage: "failed", last_error: params.jobErrorMessage });
    expect(books[0]).toMatchObject({ status: "failed", error_message: params.bookErrorMessage });
  });

  it("tries the book write a second time when the first one errors (a one-off database error)", async () => {
    const { supabase, books, log } = db({ bookWrites: ["error", "ok"] });
    expect(await failBook(supabase, params)).toEqual({ ok: true, bookMarked: true });
    expect(log).toEqual(["job", "book", "book"]);
    expect(books[0]).toMatchObject({ status: "failed" });
  });

  it("when the book write errors twice: says so (bookMarked false, never claims it was marked), and the cleanup then fixes the book", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { supabase, books, jobs } = db({ bookWrites: ["error", "error"] });
    expect(await failBook(supabase, params)).toEqual({ ok: true, bookMarked: false });
    expect(err).toHaveBeenCalled();
    // what the old code left behind forever:
    expect(jobs[0]!.stage).toBe("failed");
    expect(books[0]!.status).toBe("processing");
    // updated_at of the job is what the real table sets on failure: make it old enough, then the poll's cleanup runs
    const r = await sweepStuckBooks(supabase, LATER);
    expect(r.repairedFailedJob).toBe(1);
    expect(books[0]).toMatchObject({ status: "failed", error_message: FAILED_JOB_BOOK_MESSAGE });
  });

  it("when the app stops between the two writes (the second never completes): the job is failed, the book still processing, and the cleanup fixes it", async () => {
    const { supabase, books, jobs } = db({ bookWrites: ["throw"] });
    await expect(failBook(supabase, params)).rejects.toThrow("the app stopped");
    expect(jobs[0]!.stage).toBe("failed");
    expect(books[0]!.status).toBe("processing");
    expect((await sweepStuckBooks(supabase, LATER)).repairedFailedJob).toBe(1);
    expect(books[0]!.status).toBe("failed");
  });

  it("when the job write fails: reports it and does not touch the book", async () => {
    const { supabase, books, log } = db({ jobWriteError: "boom" });
    expect(await failBook(supabase, params)).toEqual({ ok: false, failError: "boom" });
    expect(log).toEqual(["job"]);
    expect(books[0]!.status).toBe("processing");
  });
});
