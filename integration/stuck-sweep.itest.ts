/**
 * The cleanup for books that stay on "Processing" after their job failed (card 7c), on a REAL local database: step 2b of sweepStuckBooks
 * starts from failed jobs and joins their book inside the database (books!inner), so the join, the filters and the guarded write are
 * proven here against the real schema and the real API (PostgREST), not against a stand-in. Two people.
 * Run it with: scripts/test-ingestion-timer.sh integration/stuck-sweep.itest.ts
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFakes, signJwt, type Fakes } from "./fake-services";
import { sweepStuckBooks, FAILED_JOB_BOOK_MESSAGE } from "@/lib/self-mastery/ingestion/stuck-sweep";

const CONTAINER = process.env.ULM_IT_DB_CONTAINER ?? "ulm-it-db";
const REST_PORT = Number(process.env.ULM_IT_REST_PORT ?? 54592);
const JWT_SECRET = process.env.ULM_IT_JWT_SECRET ?? "";
// their own people: the other tests that share this database use aaaaaaaa-...-a and bbbbbbbb-...-b
const USER_A = "cccccccc-0000-0000-0000-00000000000c";
const USER_B = "dddddddd-0000-0000-0000-00000000000d";

function psql(query: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" }).trim();
}
const q1 = (query: string) => psql(query).split("\n")[0] ?? "";

let fakes: Fakes;
let service: SupabaseClient;
let n = 0;

/** A book (and its job) seeded straight into the real tables. `jobAgeMs` is how long ago the job was last touched; inserted, because a later update would reset it. */
function seed(opts: { user: string; bookStatus: "processing" | "failed" | "ready"; jobStage?: string; jobAgeMs?: number; bookAgeMs?: number; withFile?: boolean }) {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const path = `${opts.user}/${id}.txt`;
  psql(
    // the table's trigger takes the owner from the signed-in caller, so the seeding session says who it is
    `select set_config('request.jwt.claim.sub', '${opts.user}', false); insert into public.books (id, user_id, title, status, file_path, created_at) values ('${id}', '${opts.user}', 'Book ${n}', '${opts.bookStatus}', '${path}', now() - interval '${Math.round((opts.bookAgeMs ?? 86_400_000) / 1000)} seconds')`,
  );
  if (opts.jobStage) {
    const leased = opts.jobStage === "queued" || opts.jobStage === "failed" || opts.jobStage === "done" ? "null" : "now() + interval '5 minutes'";
    psql(
      `insert into public.ingestion_jobs (book_id, user_id, stage, updated_at, leased_until) values ('${id}', '${opts.user}', '${opts.jobStage}', now() - interval '${Math.round((opts.jobAgeMs ?? 86_400_000) / 1000)} seconds', ${leased})`,
    );
  }
  if (opts.withFile) psql(`insert into storage.objects (bucket_id, name) values ('books', '${path}')`);
  return id;
}
/** Stuck books that other tests sharing this database may have left (processing book, job failed over two minutes ago); the sweep repairs those too. */
const alreadyStuck = () =>
  Number(q1(`select count(*) from public.books b join public.ingestion_jobs j on j.book_id = b.id where b.status = 'processing' and j.stage = 'failed' and j.updated_at < now() - interval '2 minutes'`));
const status = (id: string) => q1(`select status from public.books where id = '${id}'`);
const message = (id: string) => q1(`select coalesce(error_message, '') from public.books where id = '${id}'`);

beforeAll(async () => {
  expect(JWT_SECRET, "run this through scripts/test-ingestion-timer.sh").not.toBe("");
  fakes = await startFakes(REST_PORT);
  psql(`insert into auth.users (id, aud, role, email) values ('${USER_A}', 'authenticated', 'authenticated', 'sweep-c@example.test'), ('${USER_B}', 'authenticated', 'authenticated', 'sweep-d@example.test')`);
  psql(`insert into storage.buckets (id, name) values ('books', 'books') on conflict do nothing`);
  service = createClient(fakes.url, signJwt(JWT_SECRET, { role: "service_role" }), { auth: { persistSession: false, autoRefreshToken: false } });
});
afterAll(async () => {
  await fakes?.stop();
  // This database is shared with the other tests of the run: take every row these two people made away again (their jobs would otherwise count as open work for the timer test).
  psql(`delete from public.ingestion_jobs where user_id in ('${USER_A}', '${USER_B}')`);
  psql(`delete from storage.objects where name like '${USER_A}/%' or name like '${USER_B}/%'`);
  psql(`delete from public.books where user_id in ('${USER_A}', '${USER_B}')`);
  psql(`delete from auth.users where id in ('${USER_A}', '${USER_B}')`);
});

describe("sweepStuckBooks step 2b on the real database", () => {
  it("repairs a stuck book (job failed, book still processing) and leaves every other kind of book alone, for both people", async () => {
    const stuckA = seed({ user: USER_A, bookStatus: "processing", jobStage: "failed" });
    const stuckB = seed({ user: USER_B, bookStatus: "processing", jobStage: "failed" });
    const liveA = seed({ user: USER_A, bookStatus: "processing", jobStage: "generating_cards", jobAgeMs: 30_000 });
    const queuedB = seed({ user: USER_B, bookStatus: "processing", jobStage: "queued", jobAgeMs: 3_600_000 * 5 });
    const justFailed = seed({ user: USER_A, bookStatus: "processing", jobStage: "failed", jobAgeMs: 5_000 });
    const alreadyFailed = seed({ user: USER_B, bookStatus: "failed", jobStage: "failed" });
    const readyBook = seed({ user: USER_A, bookStatus: "ready", jobStage: "done" });
    psql(`update public.books set error_message = 'the real reason' where id = '${alreadyFailed}'`);

    // a book that was really retried: failed book + failed job + its file, then the person's own retry (the database function), so it is processing with a QUEUED job
    const retried = seed({ user: USER_A, bookStatus: "failed", jobStage: "failed", withFile: true });
    const userClient = createClient(fakes.url, "anon-key-not-checked", {
      global: { headers: { Authorization: `Bearer ${signJwt(JWT_SECRET, { sub: USER_A, role: "authenticated" })}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const retry = await userClient.rpc("retry_book_ingestion", { p_book_id: retried });
    expect(retry.data).toBe("retried");
    expect(status(retried)).toBe("processing");
    expect(q1(`select stage from public.ingestion_jobs where book_id = '${retried}'`)).toBe("queued");

    const before = alreadyStuck(); // includes stuckA and stuckB
    const result = await sweepStuckBooks(service);
    expect(result.repairedFailedJob).toBe(before);
    expect(before).toBeGreaterThanOrEqual(2);

    expect(status(stuckA)).toBe("failed");
    expect(message(stuckA)).toBe(FAILED_JOB_BOOK_MESSAGE);
    expect(status(stuckB)).toBe("failed"); // the cleanup is app-wide: every person's stuck book is repaired
    expect(message(stuckB)).toBe(FAILED_JOB_BOOK_MESSAGE);
    expect(status(liveA)).toBe("processing");
    expect(q1(`select stage from public.ingestion_jobs where book_id = '${liveA}'`)).toBe("generating_cards");
    expect(status(queuedB)).toBe("processing");
    expect(status(justFailed)).toBe("processing"); // inside the grace window: the step route's own write comes first
    expect(status(retried)).toBe("processing"); // retried: left alone
    expect(q1(`select stage from public.ingestion_jobs where book_id = '${retried}'`)).toBe("queued");
    expect(status(alreadyFailed)).toBe("failed");
    expect(message(alreadyFailed)).toBe("the real reason"); // not overwritten
    expect(status(readyBook)).toBe("ready");
    // nobody's other data was touched: the jobs of the repaired books are still failed
    expect(q1(`select count(*) from public.ingestion_jobs where book_id in ('${stuckA}', '${stuckB}') and stage = 'failed'`)).toBe("2");

    // a second poll finds nothing
    expect((await sweepStuckBooks(service)).repairedFailedJob).toBe(0);
  });

  it("finds a stuck book behind 30 older healthy long books and 30 older failed ones (the list is only failed jobs of still-processing books)", async () => {
    const healthy: string[] = [];
    for (let i = 0; i < 30; i++) healthy.push(seed({ user: USER_B, bookStatus: "processing", jobStage: "extracting_lessons", jobAgeMs: 20_000, bookAgeMs: 90_000_000 + i * 1000 }));
    // ... and behind 30 older failed jobs whose books are already failed (history)
    for (let i = 0; i < 30; i++) seed({ user: USER_A, bookStatus: "failed", jobStage: "failed", jobAgeMs: 95_000_000 + i * 1000, bookAgeMs: 95_000_000 + i * 1000 });
    const stuck = seed({ user: USER_B, bookStatus: "processing", jobStage: "failed", bookAgeMs: 80_000_000 });
    const before = alreadyStuck();
    expect((await sweepStuckBooks(service)).repairedFailedJob).toBe(before); // 25 at most per poll: before is 1 unless others left some
    expect(before).toBeGreaterThanOrEqual(1);
    expect(before).toBeLessThanOrEqual(25);
    expect(status(stuck)).toBe("failed");
    expect(healthy.filter((id) => status(id) === "processing")).toHaveLength(30);
  });
});
