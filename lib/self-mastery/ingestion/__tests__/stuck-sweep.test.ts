import { describe, it, expect, vi } from "vitest";
import { sweepStuckBooks, NO_JOB_AFTER_MS, STALLED_AFTER_MS, SWEEP_LIMIT, STUCK_BOOK_MESSAGE, FAILED_JOB_GRACE_MS, FAILED_JOB_BOOK_MESSAGE } from "../stuck-sweep";

/** A small in-memory stand-in for the two tables, honouring only the filters the sweep uses. */
type Book = { id: string; status: string; created_at: string; error_message?: string | null };
type Job = { id: string; book_id: string; stage: string; updated_at: string; leased_until?: string | null; last_error?: string | null };

function fake(books: Book[], jobs: Job[], afterRead?: (table: string, reads: Record<string, number>) => void) {
  const limits: number[] = [];
  const unbounded: string[] = [];
  const reads: Record<string, number> = {};
  const from = (table: string) => {
    const rows = (table === "books" ? books : jobs) as Record<string, unknown>[];
    const working = rows.slice();
    let limit: number | null = null;
    let embedBooks = false;
    let usedIn = false;
    let patch: Record<string, unknown> | null = null;
    const filters: ((r: Record<string, unknown>) => boolean)[] = [];
    const c: Record<string, unknown> = {};
    // select("book_id, books!inner(status)"): an inner join on the job's book, filterable as eq("books.status", ...)
    c.select = (cols?: string) => ((embedBooks = typeof cols === "string" && cols.includes("books!inner")), c);
    c.update = (p: Record<string, unknown>) => ((patch = p), c);
    c.eq = (col: string, v: unknown) => (filters.push((r) => (col === "books.status" ? (r.books as { status?: string } | undefined)?.status : r[col]) === v), c);
    c.is = (col: string, v: unknown) => (filters.push((r) => (r[col] ?? null) === v), c);
    c.in = (col: string, vs: unknown[]) => (usedIn = true, filters.push((r) => vs.includes(r[col])), c);
    c.lt = (col: string, v: string) => (filters.push((r) => String(r[col]) < v), c);
    c.not = (col: string, _op: string, v: string) => {
      const set = v.replace(/[()]/g, "").split(",");
      filters.push((r) => !set.includes(String(r[col])));
      return c;
    };
    // PostgREST or(): the two shapes the sweep uses, "col.neq.v" and "col.not.is.null", comma-separated.
    c.or = (expr: string) => {
      const preds = expr.split(",").map((part) => {
        const [col, op, ...rest] = part.split(".");
        if (op === "neq") return (r: Record<string, unknown>) => r[col!] !== rest.join(".");
        if (op === "not" && rest.join(".") === "is.null") return (r: Record<string, unknown>) => r[col!] != null;
        throw new Error(`fake or(): unsupported ${part}`);
      });
      filters.push((r) => preds.some((f) => f(r)));
      return c;
    };
    c.order = () => c;
    c.limit = (n: number) => (limits.push(n), (limit = n), c);
    c.returns = () => c;
    c.then = (resolve: (v: unknown) => void) => {
      // like the database: join, filter, then limit
      const source = embedBooks ? working.flatMap((r) => { const b = books.find((x) => x.id === r.book_id); return b ? [{ ...r, books: { status: b.status } }] : []; }) : working;
      const filtered = source.filter((r) => filters.every((f) => f(r)));
      const hit = limit === null ? filtered : filtered.slice(0, limit);
      if (!patch && limit === null && !usedIn) unbounded.push(table); // a read with neither a limit nor an id list
      if (patch) {
        hit.forEach((r) => Object.assign(rows.find((x) => x.id === r.id) ?? r, patch));
        resolve({ data: hit, error: null });
      } else {
        resolve({ data: hit, error: null });
        reads[table] = (reads[table] ?? 0) + 1;
        afterRead?.(table, reads);
      }
    };
    return c;
  };
  return { supabase: { from } as never, limits, unbounded };
}

const NOW = new Date("2026-10-25T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

describe("sweepStuckBooks", () => {
  it("fails a processing book that has had no job for over 10 minutes, with a retryable message", async () => {
    const books: Book[] = [{ id: "b1", status: "processing", created_at: ago(NO_JOB_AFTER_MS + 60_000) }];
    const { supabase } = fake(books, []);
    const r = await sweepStuckBooks(supabase, NOW);
    expect(r).toEqual({ failedNoJob: 1, failedStalled: 0, unparked: 0, repairedFailedJob: 0 });
    expect(books[0]).toMatchObject({ status: "failed", error_message: STUCK_BOOK_MESSAGE });
  });

  it("leaves alone: a young book without a job yet, and an old processing book that has a live job", async () => {
    const books: Book[] = [
      { id: "young", status: "processing", created_at: ago(60_000) },
      { id: "busy", status: "processing", created_at: ago(5 * NO_JOB_AFTER_MS) },
    ];
    const jobs: Job[] = [{ id: "j1", book_id: "busy", stage: "extracting_lessons", updated_at: ago(30_000) }];
    const { supabase } = fake(books, jobs);
    expect(await sweepStuckBooks(supabase, NOW)).toEqual({ failedNoJob: 0, failedStalled: 0, unparked: 0, repairedFailedJob: 0 });
    expect(books.map((b) => b.status)).toEqual(["processing", "processing"]);
  });

  it("fails a job untouched for over an hour (job and book), but not one that moved a minute ago, nor a done/failed one", async () => {
    const books: Book[] = ["dead", "alive", "done", "failed"].map((id) => ({ id, status: id === "done" ? "ready" : id === "failed" ? "failed" : "processing", created_at: ago(9 * STALLED_AFTER_MS) }));
    const jobs: Job[] = [
      { id: "jd", book_id: "dead", stage: "extracting_lessons", updated_at: ago(STALLED_AFTER_MS + 60_000) },
      { id: "ja", book_id: "alive", stage: "merging", updated_at: ago(60_000) },
      { id: "jn", book_id: "done", stage: "done", updated_at: ago(9 * STALLED_AFTER_MS) },
      { id: "jf", book_id: "failed", stage: "failed", updated_at: ago(9 * STALLED_AFTER_MS) },
    ];
    const { supabase } = fake(books, jobs);
    const r = await sweepStuckBooks(supabase, NOW);
    expect(r.failedStalled).toBe(1);
    expect(jobs.find((j) => j.id === "jd")).toMatchObject({ stage: "failed" });
    expect(books.find((b) => b.id === "dead")).toMatchObject({ status: "failed", error_message: STUCK_BOOK_MESSAGE });
    expect(jobs.find((j) => j.id === "ja")!.stage).toBe("merging");
    expect(books.find((b) => b.id === "done")!.status).toBe("ready");
  });

  it("does not fail a queued job that was never claimed: it is waiting its turn behind a long book (claims are FIFO, one job per poll)", async () => {
    const books: Book[] = ["slow", "waiting"].map((id) => ({ id, status: "processing", created_at: ago(9 * STALLED_AFTER_MS) }));
    const jobs: Job[] = [
      // Old job mid-run whose last advance was over an hour ago: genuinely dead.
      { id: "j-slow", book_id: "slow", stage: "extracting_lessons", updated_at: ago(STALLED_AFTER_MS + 60_000), leased_until: ago(STALLED_AFTER_MS) },
      // Uploaded later, never claimed (still 'queued', no lease), updated_at unchanged since the upload.
      { id: "j-waiting", book_id: "waiting", stage: "queued", updated_at: ago(STALLED_AFTER_MS + 60_000), leased_until: null },
    ];
    const { supabase } = fake(books, jobs);
    const r = await sweepStuckBooks(supabase, NOW);
    expect(r.failedStalled).toBe(1);
    expect(jobs.find((j) => j.id === "j-slow")!.stage).toBe("failed");
    expect(jobs.find((j) => j.id === "j-waiting")!.stage).toBe("queued");
    expect(books.find((b) => b.id === "waiting")!.status).toBe("processing");
  });

  it("does fail a job that WAS claimed and then went quiet while still at 'queued' (a lease exists)", async () => {
    const books: Book[] = [{ id: "b", status: "processing", created_at: ago(9 * STALLED_AFTER_MS) }];
    const jobs: Job[] = [{ id: "j", book_id: "b", stage: "queued", updated_at: ago(STALLED_AFTER_MS + 60_000), leased_until: ago(STALLED_AFTER_MS) }];
    const { supabase } = fake(books, jobs);
    expect((await sweepStuckBooks(supabase, NOW)).failedStalled).toBe(1);
  });

  it("is idempotent: a second poll finds nothing left to do", async () => {
    const books: Book[] = [{ id: "b1", status: "processing", created_at: ago(2 * NO_JOB_AFTER_MS) }];
    const { supabase } = fake(books, []);
    await sweepStuckBooks(supabase, NOW);
    expect(await sweepStuckBooks(supabase, NOW)).toEqual({ failedNoJob: 0, failedStalled: 0, unparked: 0, repairedFailedJob: 0 });
  });

  it("is bounded: every query is limited to SWEEP_LIMIT rows per poll", async () => {
    const { supabase, limits, unbounded } = fake([], []);
    await sweepStuckBooks(supabase, NOW);
    expect(limits.length).toBeGreaterThan(0);
    expect(limits.every((n) => n === SWEEP_LIMIT)).toBe(true);
    expect(unbounded).toEqual([]); // and no read is left without a limit (the id-list lookups are bounded by their ids)
  });

  it("never throws: housekeeping must not break the poll", async () => {
    const broken = { from: () => { throw new Error("db down"); } } as never;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(sweepStuckBooks(broken, NOW)).resolves.toEqual({ failedNoJob: 0, failedStalled: 0, unparked: 0, repairedFailedJob: 0 });
    spy.mockRestore();
  });
});

describe("sweepStuckBooks: a processing book whose job is already failed (card 7c)", () => {
  const OLD = 9 * STALLED_AFTER_MS;

  it("repairs it: the app stopped between failing the job and failing the book, so the book would stay on Processing forever", async () => {
    const books: Book[] = [{ id: "b", status: "processing", created_at: ago(OLD) }];
    const jobs: Job[] = [{ id: "j", book_id: "b", stage: "failed", updated_at: ago(FAILED_JOB_GRACE_MS + 60_000), last_error: "extracting_lessons: exhausted 3 attempts" }];
    const { supabase } = fake(books, jobs);
    const r = await sweepStuckBooks(supabase, NOW);
    expect(r).toEqual({ failedNoJob: 0, failedStalled: 0, unparked: 0, repairedFailedJob: 1 });
    expect(books[0]).toMatchObject({ status: "failed", error_message: FAILED_JOB_BOOK_MESSAGE });
    expect(jobs[0]!.stage).toBe("failed");
  });

  it("gives the step route's own second write a moment first: a job that failed seconds ago is left alone", async () => {
    const books: Book[] = [{ id: "b", status: "processing", created_at: ago(OLD) }];
    const jobs: Job[] = [{ id: "j", book_id: "b", stage: "failed", updated_at: ago(5_000) }];
    const { supabase } = fake(books, jobs);
    expect((await sweepStuckBooks(supabase, NOW)).repairedFailedJob).toBe(0);
    expect(books[0]!.status).toBe("processing");
  });

  it("leaves a retried book alone (job back on queued, book processing), also when its job row is old and was claimed before", async () => {
    const books: Book[] = [{ id: "retried", status: "processing", created_at: ago(OLD) }];
    const jobs: Job[] = [{ id: "j", book_id: "retried", stage: "queued", updated_at: ago(FAILED_JOB_GRACE_MS * 5), leased_until: null, last_error: null }];
    const { supabase } = fake(books, jobs);
    const r = await sweepStuckBooks(supabase, NOW);
    expect(r).toEqual({ failedNoJob: 0, failedStalled: 0, unparked: 0, repairedFailedJob: 0 });
    expect(books[0]).toMatchObject({ status: "processing" });
    expect(jobs[0]!.stage).toBe("queued");
  });

  it("leaves alone a book with a live job at any stage, and books that are not processing", async () => {
    const books: Book[] = [
      { id: "live", status: "processing", created_at: ago(OLD) },
      { id: "ready", status: "ready", created_at: ago(OLD) },
      { id: "failedAlready", status: "failed", created_at: ago(OLD), error_message: "the real reason" },
    ];
    const jobs: Job[] = [
      { id: "j1", book_id: "live", stage: "generating_cards", updated_at: ago(30_000), leased_until: ago(-60_000) },
      { id: "j2", book_id: "ready", stage: "failed", updated_at: ago(OLD) },
      { id: "j3", book_id: "failedAlready", stage: "failed", updated_at: ago(OLD) },
    ];
    const { supabase } = fake(books, jobs);
    expect((await sweepStuckBooks(supabase, NOW)).repairedFailedJob).toBe(0);
    expect(books.map((b) => b.status)).toEqual(["processing", "ready", "failed"]);
    expect(books[2]!.error_message).toBe("the real reason");
  });

  it("does not overwrite a book that the step route failed with its own message in the meantime (the write is guarded by status processing)", async () => {
    const books: Book[] = [{ id: "b", status: "processing", created_at: ago(OLD) }];
    const jobs: Job[] = [{ id: "j", book_id: "b", stage: "failed", updated_at: ago(OLD) }];
    // the step route's second write lands right after the repair step has read the failed job (the 3rd read of jobs: no-job check, stalled jobs, then failed jobs)
    const { supabase } = fake(books, jobs, (table, reads) => {
      if (table === "ingestion_jobs" && reads.ingestion_jobs === 3) Object.assign(books[0]!, { status: "failed", error_message: "the specific message" });
    });
    expect((await sweepStuckBooks(supabase, NOW)).repairedFailedJob).toBe(0); // the guarded write changed nothing, so nothing is counted
    expect(books[0]).toMatchObject({ status: "failed", error_message: "the specific message" });
  });

  it("finds a stuck book behind 30 older healthy ones: only failed jobs are looked at, so healthy books cannot fill the list", async () => {
    const books: Book[] = [];
    const jobs: Job[] = [];
    for (let i = 0; i < 30; i++) {
      books.push({ id: `healthy-${i}`, status: "processing", created_at: ago(OLD + (30 - i) * 1000) }); // all OLDER than the stuck one
      jobs.push({ id: `hj-${i}`, book_id: `healthy-${i}`, stage: "generating_cards", updated_at: ago(30_000), leased_until: ago(-60_000) });
    }
    books.push({ id: "stuck", status: "processing", created_at: ago(OLD) });
    jobs.push({ id: "sj", book_id: "stuck", stage: "failed", updated_at: ago(OLD) });
    const { supabase } = fake(books, jobs);
    expect((await sweepStuckBooks(supabase, NOW)).repairedFailedJob).toBe(1);
    expect(books.find((b) => b.id === "stuck")!.status).toBe("failed");
    expect(books.filter((b) => b.id.startsWith("healthy") && b.status === "processing")).toHaveLength(30);
  });

  it("finds a stuck book behind 30 older FAILED jobs whose books are already failed (history must not fill the list either)", async () => {
    const books: Book[] = [];
    const jobs: Job[] = [];
    for (let i = 0; i < 30; i++) {
      books.push({ id: `old-${i}`, status: "failed", created_at: ago(OLD + (30 - i) * 1000), error_message: "the real reason" });
      jobs.push({ id: `oj-${i}`, book_id: `old-${i}`, stage: "failed", updated_at: ago(OLD + (30 - i) * 1000) });
    }
    books.push({ id: "stuck", status: "processing", created_at: ago(OLD) });
    jobs.push({ id: "sj", book_id: "stuck", stage: "failed", updated_at: ago(OLD) });
    const { supabase } = fake(books, jobs);
    expect((await sweepStuckBooks(supabase, NOW)).repairedFailedJob).toBe(1);
    expect(books.find((b) => b.id === "stuck")!.status).toBe("failed");
  });

  it("is idempotent", async () => {
    const books: Book[] = [{ id: "b", status: "processing", created_at: ago(OLD) }];
    const jobs: Job[] = [{ id: "j", book_id: "b", stage: "failed", updated_at: ago(OLD) }];
    const { supabase } = fake(books, jobs);
    await sweepStuckBooks(supabase, NOW);
    expect((await sweepStuckBooks(supabase, NOW)).repairedFailedJob).toBe(0);
  });
});
