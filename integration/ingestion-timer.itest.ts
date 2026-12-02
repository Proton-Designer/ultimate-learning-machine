/**
 * Upload and timer, TOGETHER, on a local throwaway database.
 *
 * Real: the Postgres schema (migration), PostgREST, row-level security, pg_net and pg_cron's own SQL, the upload actions, the
 * processing route and everything it calls. Faked: Storage (in memory) and AI (none exists: nobody has a key, a connected agent
 * does the model steps, and every request to a host other than this machine is refused).
 * Run it with scripts/test-ingestion-timer.sh.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakes, serveRoute, signJwt, type Fakes } from "./fake-services";

const CONTAINER = process.env.ULM_IT_DB_CONTAINER ?? "ulm-it-db";
const REST_PORT = Number(process.env.ULM_IT_REST_PORT ?? 54592);
const JWT_SECRET = process.env.ULM_IT_JWT_SECRET ?? "";
const ROUTE_SECRET = "timer-test-secret-0123456789abcdef";
const USER_A = "aaaaaaaa-0000-0000-0000-00000000000a";

function psql(query: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-c", query], { encoding: "utf8" }).trim();
}
const q1 = (query: string) => psql(query).split("\n")[0] ?? "";

async function until<T>(what: string, read: () => T | Promise<T>, ok: (v: T) => boolean, timeoutMs = 90_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  let last: T = await read();
  while (!ok(last)) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}; last value: ${JSON.stringify(last)}`);
    await new Promise((r) => setTimeout(r, 400));
    last = await read();
  }
  return last;
}

let fakes: Fakes;
let route: Awaited<ReturnType<typeof serveRoute>>;
let userClient: SupabaseClient;
const outsideRequests: string[] = [];

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => userClient }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));

function makeUserClient(): SupabaseClient {
  const client = createClient(fakes.url, "anon-key-not-checked", {
    global: { headers: { Authorization: `Bearer ${signJwt(JWT_SECRET, { sub: USER_A, role: "authenticated" })}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  (client.auth as unknown as { getClaims: unknown }).getClaims = async () => ({ data: { claims: { sub: USER_A, email: "a@example.test" } }, error: null });
  return client;
}

/** Fires the timer's own SQL (the exact command pg_cron runs every minute). pg_net then calls the route asynchronously. */
function fireTimer() {
  const command = psql("select command from cron.job where jobname = 'ulm-ingestion-driver-every-1min'");
  expect(command).toContain("net.http_post");
  psql(command);
}

async function uploadFile(filename: string, bytes: Buffer, contentType: string) {
  const actions = await import("@/app/(app)/personal/self-mastery-actions");
  const prepared = await actions.prepareBookUpload("Timer test book", "", "standard", bytes.length, filename);
  if (!prepared.ok) throw new Error(`prepare refused: ${prepared.message}`);
  const form = new FormData();
  form.append("cacheControl", "3600");
  form.append("", new Blob([new Uint8Array(bytes)], { type: contentType }));
  const put = await fetch(`${fakes.url}/storage/v1/object/upload/sign/books/${prepared.path}?token=${prepared.token}`, { method: "PUT", body: form });
  expect(put.status).toBe(200);
  const finalized = await actions.finalizeBookUpload(prepared.bookId, prepared.path);
  return { prepared, finalized };
}

const SAMPLE_TEXT = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}. Spaced repetition works because each recall strengthens the memory trace. `.repeat(12)).join("\n\n");

beforeAll(async () => {
  expect(JWT_SECRET, "run this through scripts/test-ingestion-timer.sh").not.toBe("");
  fakes = await startFakes(REST_PORT);

  // Refuse every request that does not stay on this machine: no AI service, no real project, nothing outside.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (!["127.0.0.1", "localhost", "host.docker.internal"].includes(url.hostname)) {
      outsideRequests.push(url.toString());
      throw new Error(`blocked outgoing request to ${url.hostname}`);
    }
    return realFetch(input, init);
  }) as typeof fetch;

  process.env.NEXT_PUBLIC_SUPABASE_URL = fakes.url;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key-not-checked";
  process.env.SUPABASE_SERVICE_ROLE_KEY = signJwt(JWT_SECRET, { role: "service_role" });
  process.env.SELF_MASTERY_INGESTION_SECRET = ROUTE_SECRET;
  delete process.env.SELF_MASTERY_DEV_PROVIDER_URL;

  const { POST } = await import("@/app/api/self-mastery/ingestion/step/route");
  route = await serveRoute(POST);

  psql(`insert into auth.users (id, aud, role, email) values ('${USER_A}', 'authenticated', 'authenticated', 'a@example.test')`);
  // A connected agent: the person has no AI key, so the model steps are the agent's, and nothing in this test calls an AI service.
  psql(`insert into public.mcp_access_tokens (user_id, token_hash, token_last4, scopes) values ('${USER_A}', 'hash-for-test', 'test', array['read','write','jobs'])`);
  psql(`select vault.create_secret('http://host.docker.internal:${route.port}', 'app_url')`);
  psql(`select vault.create_secret('${ROUTE_SECRET}', 'self_mastery_ingestion_secret')`);
  userClient = makeUserClient();
});

afterAll(async () => {
  await route?.stop();
  await fakes?.stop();
});

beforeEach(() => {
  fakes.downloadDelayMs.value = 0;
  fakes.failDownloadFor.clear();
});

const jobOf = (bookId: string, cols: string) => q1(`select ${cols} from public.ingestion_jobs where book_id = '${bookId}'`);
const openJobExists = () =>
  q1(`select exists (select 1 from public.ingestion_jobs j where j.cursor_attempt < j.max_attempts and j.stage not in ('done','failed') and j.waiting_on_agent_since is null)`) === "t";
const routeUrl = () => `http://127.0.0.1:${route.port}/api/self-mastery/ingestion/step`;

describe("upload, then the timer", () => {
  it("a person uploads a file, the timer's own SQL calls the route, and the job moves to the next stages", async () => {
    // a live driver is what lets uploads in: one authenticated call to the route records the heartbeat
    const hb = await fetch(routeUrl(), { method: "POST", headers: { authorization: `Bearer ${ROUTE_SECRET}` }, body: "{}" });
    expect(hb.status).toBe(200);

    const { prepared, finalized } = await uploadFile("notes.txt", Buffer.from(SAMPLE_TEXT), "text/plain");
    expect(finalized).toEqual({ ok: true, bookId: prepared.bookId });
    expect(prepared.path).toBe(`${USER_A}/${prepared.bookId}.txt`);
    expect(q1(`select status || '/' || file_size_bytes from public.books where id = '${prepared.bookId}'`)).toBe(`processing/${Buffer.byteLength(SAMPLE_TEXT)}`);
    expect(jobOf(prepared.bookId, "stage")).toBe("queued");
    expect(openJobExists()).toBe(true);

    const before = route.calls.length;
    fireTimer();
    await until("the route to be called by the database", () => route.calls.length, (n) => n > before);
    expect(route.calls[before]?.authorization).toBe(`Bearer ${ROUTE_SECRET}`);

    // queued -> (chunking and embedding work) -> extracting_lessons, where the person's connected agent takes over
    await until("the job to reach extracting_lessons", () => jobOf(prepared.bookId, "stage"), (st) => st === "extracting_lessons");
    expect(q1(`select stage from public.books where id = '${prepared.bookId}'`)).toBe("extracting_lessons");
    const chunks = Number(q1(`select count(*) from public.source_chunks where book_id = '${prepared.bookId}'`));
    expect(chunks).toBeGreaterThan(1);
    expect(Number(q1(`select count(distinct sort_order) from public.source_chunks where book_id = '${prepared.bookId}'`))).toBe(chunks);
    expect(q1(`select count(*) from public.ingestion_job_stage_attempts where job_id = '${jobOf(prepared.bookId, "id")}' and succeeded is not true`)).toBe("0");
    expect(jobOf(prepared.bookId, "waiting_on_agent_since is not null")).toBe("t");
    // an agent job exists for the next step, and the timer now leaves this book alone (it waits for the agent)
    expect(Number(q1(`select count(*) from public.agent_jobs where user_id = '${USER_A}'`))).toBeGreaterThan(0);
    expect(openJobExists()).toBe(false);
    expect(outsideRequests).toEqual([]);
  });

  it("a job that keeps failing stops after its attempts and fails the book", async () => {
    const { prepared, finalized } = await uploadFile("broken.txt", Buffer.from(SAMPLE_TEXT), "text/plain");
    expect(finalized.ok).toBe(true);
    const jobId = jobOf(prepared.bookId, "id");
    const maxAttempts = Number(jobOf(prepared.bookId, "max_attempts"));
    expect(maxAttempts).toBe(3);
    fakes.failDownloadFor.add(prepared.path); // Storage answers 500 for this file from now on

    // A failed attempt keeps the job's six-minute lease, so the next try only happens after the lease has run out. Instead of waiting
    // six minutes per try, the test lets the lease expire by hand between tries (that is the only thing standing in for time passing).
    for (let i = 0; i < 8 && jobOf(prepared.bookId, "stage") !== "failed"; i++) {
      const calls = route.calls.length;
      fireTimer();
      await until("the route to be called", () => route.calls.length, (n) => n > calls);
      await until("a try to be recorded", () => Number(q1(`select count(*) from public.ingestion_job_stage_attempts where job_id = '${jobId}' and succeeded is not null`)), (n) => n >= i + 1);
      psql(`update public.ingestion_jobs set leased_until = now() - interval '1 second' where id = '${jobId}' and stage not in ('failed', 'done')`);
    }
    expect(jobOf(prepared.bookId, "stage")).toBe("failed");
    expect(jobOf(prepared.bookId, "cursor_attempt")).toBe(String(maxAttempts));
    // The route fails the JOB first and the BOOK a moment later (two writes, card 7c): the loop above stops the instant it sees the job
    // failed, so wait for the book's status to follow instead of reading it in that gap. The check itself is unchanged: the book must end up failed.
    await until("the book to be marked failed", () => q1(`select status from public.books where id = '${prepared.bookId}'`), (st) => st === "failed");
    expect(q1(`select status from public.books where id = '${prepared.bookId}'`)).toBe("failed");
    expect(jobOf(prepared.bookId, "coalesce(last_error, '') <> ''")).toBe("t");
    // exactly max_attempts tries were made, no more
    expect(q1(`select count(*) from public.ingestion_job_stage_attempts where job_id = '${jobId}' and succeeded = false`)).toBe(String(maxAttempts));
    expect(fakes.downloads.filter((d) => d === prepared.path).length).toBe(maxAttempts);
    // and the timer no longer has anything to do for it
    expect(openJobExists()).toBe(false);
    const callsNow = route.calls.length;
    const downloadsNow = fakes.downloads.length;
    await new Promise((r) => setTimeout(r, 1500));
    expect(route.calls.length).toBe(callsNow);
    expect(fakes.downloads.length).toBe(downloadsNow);
  });

  it("two calls at once do not run the same step twice", async () => {
    const { prepared, finalized } = await uploadFile("race.txt", Buffer.from(SAMPLE_TEXT), "text/plain");
    expect(finalized.ok).toBe(true);
    fakes.downloadDelayMs.value = 1200; // the first step is slow, so the two calls really overlap
    const post = () => fetch(routeUrl(), { method: "POST", headers: { authorization: `Bearer ${ROUTE_SECRET}` }, body: "{}" });
    const [r1, r2] = await Promise.all([post(), post()]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    await until("the job to reach extracting_lessons", () => jobOf(prepared.bookId, "stage"), (st) => st === "extracting_lessons");
    const jobId = jobOf(prepared.bookId, "id");
    // the file was fetched once, every (stage, chunk) was done once, and no chunk exists twice
    expect(fakes.downloads.filter((d) => d === prepared.path).length).toBe(1);
    expect(psql(`select stage, chunk_index, count(*) from public.ingestion_job_stage_attempts where job_id = '${jobId}' group by 1, 2 having count(*) > 1`)).toBe("");
    const chunks = Number(q1(`select count(*) from public.source_chunks where book_id = '${prepared.bookId}'`));
    expect(Number(q1(`select count(distinct sort_order) from public.source_chunks where book_id = '${prepared.bookId}'`))).toBe(chunks);
  });

  it("with the wrong secret in the database's vault the route refuses and nothing moves; with no secrets the timer does nothing", async () => {
    fakes.downloadDelayMs.value = 0;
    const { prepared, finalized } = await uploadFile("guarded.txt", Buffer.from(SAMPLE_TEXT), "text/plain");
    expect(finalized.ok).toBe(true);
    const secretId = q1("select id from vault.secrets where name = 'self_mastery_ingestion_secret'");
    const urlId = q1("select id from vault.secrets where name = 'app_url'");
    try {
      psql(`select vault.update_secret('${secretId}', 'not-the-secret')`);
      const before = route.calls.length;
      fireTimer();
      await until("the route to be called", () => route.calls.length, (n) => n > before);
      await until("the refusal to be recorded", () => q1("select status_code from net._http_response order by id desc limit 1"), (v) => v === "401");
      expect(jobOf(prepared.bookId, "stage")).toBe("queued");
      expect(jobOf(prepared.bookId, "cursor_attempt")).toBe("0");

      // no app address in the vault: the timer sends nothing
      psql(`select vault.update_secret('${urlId}', 'http://host.docker.internal:${route.port}', 'app_url_removed')`);
      const callsBefore = route.calls.length;
      fireTimer();
      await new Promise((r) => setTimeout(r, 2500));
      expect(route.calls.length).toBe(callsBefore);
    } finally {
      psql(`select vault.update_secret('${secretId}', '${ROUTE_SECRET}')`);
      psql(`select vault.update_secret('${urlId}', 'http://host.docker.internal:${route.port}', 'app_url')`);
    }
    // with the right secrets back, the same timer call moves the job
    const before = route.calls.length;
    fireTimer();
    await until("the route to be called", () => route.calls.length, (n) => n > before);
    await until("the job to move on", () => jobOf(prepared.bookId, "stage"), (st) => st !== "queued");
  });

  it("pg_cron itself calls the route within a minute when a job is open (not only our manual run of its SQL)", async () => {
    const { prepared, finalized } = await uploadFile("cron.txt", Buffer.from(SAMPLE_TEXT), "text/plain");
    expect(finalized.ok).toBe(true);
    expect(q1("select count(*) from cron.job where jobname = 'ulm-ingestion-driver-every-1min' and active")).toBe("1");
    const before = route.calls.length;
    await until("pg_cron to call the route", () => route.calls.length, (n) => n > before, 150_000);
    await until("the job to move on", () => jobOf(prepared.bookId, "stage"), (st) => st !== "queued");
  }, 240_000);
});
