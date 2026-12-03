/**
 * Half characters and NULs in older save paths (card "Emoji bug in older code"), on a local throwaway database.
 *
 * Postgres refuses a NUL and half a character (one half of an emoji, say). Wherever text from a file, an AI or a person is cut or passed on as it came,
 * one such character can refuse the whole row. REAL: the schema, PostgREST, row rules, the upload actions, the processing route and stages, the agent
 * work queue, the reader, rename, review and note code. FAKED: Storage (in memory); AI (a connected agent does the model steps; nothing leaves this machine).
 * Run: scripts/test-ingestion-timer.sh integration/stored-text.itest.ts
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { makeEpub, makePdf } from "@/lib/file-reading/__tests__/helpers";
import { startFakes, serveRoute, signJwt, type Fakes } from "./fake-services";

const CONTAINER = process.env.ULM_IT_DB_CONTAINER ?? "ulm-it-db";
const REST_PORT = Number(process.env.ULM_IT_REST_PORT ?? 54592);
const JWT_SECRET = process.env.ULM_IT_JWT_SECRET ?? "";
const ROUTE_SECRET = "stored-text-secret-0123456789abcdef";
const USER = "cccccccc-7777-0000-0000-00000000000c";

const NUL = "\u0000";
const HALF = "\ud83d"; // the first half of an emoji, alone
const EMOJI = "\u{1F600}";
/** `max` units long once `EMOJI` starts at unit max - 1: a plain slice(0, max) keeps only its first half. */
const straddling = (max: number, fill = "a") => fill.repeat(max - 1) + EMOJI + fill.repeat(5);

function psql(query: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" }).trim();
}
const q1 = (query: string) => psql(query).split("\n")[0] ?? "";

let fakes: Fakes;
let route: Awaited<ReturnType<typeof serveRoute>>;
let userClient: SupabaseClient;
let service: SupabaseClient;

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => userClient }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));

function clientFor(claims: Record<string, unknown>, sub?: string): SupabaseClient {
  const client = createClient(fakes.url, "anon-key-not-checked", { global: { headers: { Authorization: `Bearer ${signJwt(JWT_SECRET, claims)}` } }, auth: { persistSession: false, autoRefreshToken: false } });
  if (sub) (client.auth as unknown as { getClaims: unknown }).getClaims = async () => ({ data: { claims: { sub, email: "c@example.test" } }, error: null });
  return client;
}

const realFetch = globalThis.fetch;
beforeAll(async () => {
  expect(JWT_SECRET, "run this through scripts/test-ingestion-timer.sh").not.toBe("");
  fakes = await startFakes(REST_PORT);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (!["127.0.0.1", "localhost", "host.docker.internal"].includes(url.hostname)) throw new Error(`blocked outgoing request to ${url.hostname}`);
    return realFetch(input, init);
  }) as typeof fetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = fakes.url;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key-not-checked";
  process.env.SUPABASE_SERVICE_ROLE_KEY = signJwt(JWT_SECRET, { role: "service_role" });
  process.env.SELF_MASTERY_INGESTION_SECRET = ROUTE_SECRET;
  delete process.env.SELF_MASTERY_DEV_PROVIDER_URL;
  const { POST } = await import("@/app/api/self-mastery/ingestion/step/route");
  route = await serveRoute(POST);
  // the planted-mistake run uses one database many times: start from nothing of this person's every time
  psql(`select public.purge_user_data('${USER}'::uuid)`);
  psql(`insert into auth.users (id, aud, role, email) values ('${USER}', 'authenticated', 'authenticated', 'c@example.test')`);
  psql(`insert into public.profiles (user_id) values ('${USER}') on conflict do nothing`);
  psql(`insert into public.mcp_access_tokens (user_id, token_hash, token_last4, scopes) values ('${USER}', 'hash-stored-text', 'text', array['read','write','jobs'])`);
  userClient = clientFor({ sub: USER, role: "authenticated" }, USER);
  service = clientFor({ role: "service_role" });
  // a live driver is what lets uploads in
  expect((await step()).status).toBe(200);
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  await route?.stop();
  await fakes?.stop();
});

const step = () => fetch(`http://127.0.0.1:${route.port}/api/self-mastery/ingestion/step`, { method: "POST", headers: { authorization: `Bearer ${ROUTE_SECRET}` }, body: "{}" });
const jobOf = (bookId: string, cols: string) => q1(`select ${cols} from public.ingestion_jobs where book_id = '${bookId}'`);

const PARAGRAPH = "Spaced repetition works because each recall strengthens the memory trace. ";
const body = (extra = "") => Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1}. ${PARAGRAPH.repeat(10)}`).join("\n\n") + `\n\n${extra}\n`;

async function upload(filename: string, bytes: Uint8Array, contentType: string, title = "Stored text book", author = ""): Promise<string> {
  const actions = await import("@/app/(app)/personal/self-mastery-actions");
  const prepared = await actions.prepareBookUpload(title, author, "standard", bytes.length, filename);
  if (!prepared.ok) throw new Error(`prepare refused: ${prepared.message}`);
  const form = new FormData();
  form.append("cacheControl", "3600");
  form.append("", new Blob([new Uint8Array(bytes)], { type: contentType }));
  expect((await fetch(`${fakes.url}/storage/v1/object/upload/sign/books/${prepared.path}?token=${prepared.token}`, { method: "PUT", body: form })).status).toBe(200);
  expect(await actions.finalizeBookUpload(prepared.bookId, prepared.path)).toMatchObject({ ok: true });
  return prepared.bookId;
}

/** Calls the processing route until the book's job reaches `stage` (or fails a try: then the error is thrown). */
async function drive(bookId: string, stage: string, calls = 40): Promise<void> {
  for (let i = 0; i < calls; i++) {
    const now = jobOf(bookId, "stage");
    if (now === stage) return;
    const bad = q1(`select stage || ': ' || coalesce(error, '?') from public.ingestion_job_stage_attempts where job_id = '${jobOf(bookId, "id")}' and succeeded = false order by started_at desc limit 1`);
    if (bad) throw new Error(`a processing try failed: ${bad}`);
    if (now === "failed") throw new Error(`the job failed: ${jobOf(bookId, "last_error")}`);
    await step();
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`the job stayed at ${jobOf(bookId, "stage")}; last tries: ${psql(`select stage || ' ' || coalesce(succeeded::text, 'open') || ' ' || coalesce(error, '') from public.ingestion_job_stage_attempts where job_id = '${jobOf(bookId, "id")}' order by started_at desc limit 3`)}`);
}
const chunkText = (bookId: string) => psql(`select string_agg(text, ' ' order by sort_order) from public.source_chunks where book_id = '${bookId}'`);

describe("book processing: text from a file", () => {
  it("a very long run without spaces, with an emoji where it has to be cut: the book is processed and the emoji stays whole", async () => {
    const book = await upload("long.txt", Buffer.from(body(straddling(16_000) + "b".repeat(300))), "text/plain");
    await drive(book, "extracting_lessons");
    expect(chunkText(book).split(EMOJI)).toHaveLength(2);
    expect(chunkText(book)).not.toContain("�");
  });

  it("a NUL in a Markdown heading far into the file: the book is processed", async () => {
    const md = `# One\n\n${body()}\n\n# Chapter${NUL} two\n\n${body()}`;
    const book = await upload("nul.md", Buffer.from(md), "text/markdown");
    await drive(book, "extracting_lessons");
    expect(psql(`select title from public.book_sections where book_id = '${book}' order by sort_order`)).toContain("Chapter two");
  });

  it("a NUL in an EPUB's chapter name: the book is processed", async () => {
    const html = (h: string) => `<html><body><h1>${h}</h1>${body().split("\n\n").map((p) => `<p>${p}</p>`).join("")}</body></html>`;
    const epub = makeEpub({ title: "T", chapters: [{ file: "a.xhtml", html: html("A"), tocTitle: `First${NUL} chapter` }, { file: "b.xhtml", html: html("B"), tocTitle: "Second" }] });
    const book = await upload("nul.epub", epub, "application/epub+zip");
    await drive(book, "extracting_lessons");
    expect(psql(`select title from public.book_sections where book_id = '${book}' order by sort_order`)).toContain("First chapter");
  });

  it("a NUL and half a character in a PDF's bookmarks: the book is processed", async () => {
    const lines = Array.from({ length: 40 }, () => PARAGRAPH.trim());
    const pdf = makePdf([{ lines }, { lines }, { lines }], [{ title: "OUTLINEONE", page: 1 }, { title: "OUTLINETWO", page: 2 }]);
    const text = Buffer.from(pdf).toString("latin1").replace("(OUTLINEONE)", "<FEFF0041000000420043>").replace("(OUTLINETWO)", "<FEFF0044D83D0045>");
    const book = await upload("marks.pdf", Buffer.from(text, "latin1"), "application/pdf");
    await drive(book, "extracting_lessons");
    expect(Number(q1(`select count(*) from public.book_sections where book_id = '${book}'`))).toBeGreaterThanOrEqual(2);
  });

  it("an author name with an emoji where the upload cuts it, and a NUL in the title: the upload is accepted", async () => {
    const book = await upload("author.txt", Buffer.from(body()), "text/plain", `A title${NUL} here`, straddling(300));
    expect(q1(`select title from public.books where id = '${book}'`)).toBe("A title here");
  });
});

describe("book processing: text from an AI (the same writes serve the person's own key and a connected agent)", () => {
  const quote = "Spaced repetition works because each recall strengthens the memory trace.";
  const lesson = {
    title: `Recall strengthens memory${NUL}`,
    core_claim: `Bringing something back to mind makes you remember it better ${HALF} next time.`,
    mechanism: `Effort during retrieval${NUL} builds it.`,
    action_template: `Test yourself before rereading ${HALF}.`,
    provenance_quote: quote,
  };
  async function claim(book: string, stage: string) {
    const core = await import("@/lib/agent-jobs/core");
    for (let i = 0; i < 30; i++) {
      const id = q1(`select id from public.agent_jobs where subject_id = '${book}' and status = 'pending' and input->>'stage' = '${stage}' order by created_at limit 1`);
      if (id) {
        const [job] = await core.claimAgentJobsCore(userClient, { id });
        if (job) return job;
      }
      await step();
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`no ${stage} job: ${psql(`select status || ' ' || coalesce(input->>'stage','') from public.agent_jobs where subject_id = '${book}'`)}; book at ${jobOf(book, "stage")}`);
  }
  const submit = async (id: string, result: unknown) => (await import("@/lib/agent-jobs/core")).submitAgentJobCore(userClient, USER, { id, result });

  it("lessons, questions and the check of a whole book arrive with NULs and half characters: the book becomes ready with all of it saved", async () => {
    const book = await upload("agent.txt", Buffer.from(body()), "text/plain");
    await drive(book, "extracting_lessons");
    const chunks = Number(q1(`select count(*) from public.source_chunks where book_id = '${book}'`));
    for (let i = 0; i < chunks; i++) await submit((await claim(book, "extracting_lessons")).id, { lessons: i === 0 ? [lesson] : [] });
    expect(q1(`select count(*) from public.lessons where book_id = '${book}'`)).toBe("1");
    await submit((await claim(book, "verifying_grounding")).id, { passage_point: `p${NUL}`, verdict: "SUPPORTS", reason: `fine${NUL}` });
    await submit((await claim(book, "generating_cards")).id, {
      free_recall_prompt: `What does recalling something do${NUL}?`,
      application_prompt: `You have an exam on Friday ${HALF} and one hour tonight. What do you do?`,
      application_answer: `Test yourself${NUL} instead of rereading.`,
      why_prompt: `Why does recall help ${HALF}?`,
    });
    expect(Number(q1(`select count(*) from public.cards where book_id = '${book}'`))).toBeGreaterThan(0);
    await drive(book, "done");
    expect(q1(`select status from public.books where id = '${book}'`)).toBe("ready");
    // the quote is still, character for character, in the book's own text
    expect(q1(`select count(*) from public.lessons l join public.source_chunks c on c.id = l.source_chunk_id where l.book_id = '${book}' and position(l.provenance_quote in c.text) > 0`)).toBe("1");
  });

  it("an agent gives up with a long reason cut inside an emoji, or with a NUL in it: it can, and the book says so", async () => {
    const core = await import("@/lib/agent-jobs/core");
    const book = await upload("fail.txt", Buffer.from(body()), "text/plain");
    await drive(book, "extracting_lessons");
    const job = await claim(book, "extracting_lessons");
    await core.failAgentJobCore(userClient, { id: job.id, reason: `${NUL}${straddling(160, "r")}` });
    // the parked book is woken as the timer's cleanup does for a dead step
    expect((await userClient.rpc("unpark_ingestion_for_book", { p_book_id: book })).error).toBeNull();
    for (let i = 0; i < 30 && q1(`select status from public.books where id = '${book}'`) === "processing"; i++) {
      await step();
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(q1(`select status || ' ' || (error_message like 'Your agent couldn''t finish%')::text from public.books where id = '${book}'`)).toBe("failed true");
    // cut before the emoji, not through it
    expect(q1(`select error_message from public.books where id = '${book}'`)).toContain(`(${"r".repeat(159)})`);
  });

  it("section summaries with a NUL and half a character are saved", async () => {
    const { summarizeBookSections } = await import("@/lib/self-mastery/ingestion/summarize-sections");
    const book = await upload("sum.txt", Buffer.from(body()), "text/plain");
    await drive(book, "extracting_lessons");
    const outcomes = await summarizeBookSections(service, book, { summarizeSection: async () => ({ summary: `A summary${NUL} ${HALF}.` }) } as never, "model", "m");
    expect(outcomes.map((o) => o.status)).toEqual(outcomes.map(() => "summarized"));
  });

  it("a processing error whose words hold a NUL or half a character is still recorded, and the book can still be marked failed", async () => {
    const { bracketStage } = await import("@/lib/self-mastery/ingestion/telemetry");
    const { failBook } = await import("@/lib/self-mastery/ingestion/fail-book");
    const book = await upload("err.txt", Buffer.from(body()), "text/plain");
    const jobId = jobOf(book, "id");
    await expect(bracketStage(service as never, { jobId, stage: "queued", attempt: 1 }, async () => {
      throw new Error(`boom ${NUL} ${HALF}`);
    })).rejects.toThrow("boom");
    expect(q1(`select count(*) from public.ingestion_job_stage_attempts where job_id = '${jobId}' and succeeded = false and error like 'boom%'`)).toBe("1");
    expect(await failBook(service, { jobId, bookId: book, jobErrorMessage: `bad ${NUL} ${HALF}`, bookErrorMessage: `Failed ${HALF}${NUL}.` })).toEqual({ ok: true, bookMarked: true });
  });
});

describe("the reader: titles, highlights, notes", () => {
  const reader = () => import("@/lib/reader/server/core");
  async function paste(text: string, extra: Record<string, unknown> = {}) {
    const core = await reader();
    const made = await core.createReaderImportCore(userClient as never, USER, { kind: "paste", ...extra });
    if (!made.ok) throw new Error(`create: ${made.message}`);
    const form = new FormData();
    form.append("cacheControl", "3600");
    form.append("", new Blob([text], { type: "text/plain" }));
    await fetch(`${fakes.url}/storage/v1/object/upload/sign/books/${made.upload!.path}?token=${made.upload!.token}`, { method: "PUT", body: form });
    const prepared = await core.prepareReaderDocCore(userClient as never, USER, made.bookId);
    return { bookId: made.bookId, prepared };
  }

  it("pasted text whose first words are long, with an emoji where the title is cut: it is imported", async () => {
    const { bookId, prepared } = await paste(`${straddling(200, "w")} and more words to read. `.repeat(3));
    expect(prepared).toMatchObject({ ok: true });
    expect(q1(`select reader_status from public.books where id = '${bookId}'`)).toBe("ready");
  });

  it("an EPUB whose own title and author hold a NUL: it is imported", async () => {
    const core = await reader();
    const epub = makeEpub({ title: `The${NUL} Title`, author: `An${NUL} Author`, chapters: [{ file: "a.xhtml", html: `<html><body><p>${PARAGRAPH.repeat(30)}</p></body></html>` }] });
    const made = await core.createReaderImportCore(userClient as never, USER, { kind: "file", filename: "n.epub", fileSizeBytes: epub.length });
    if (!made.ok) throw new Error(made.message);
    const form = new FormData();
    form.append("cacheControl", "3600");
    form.append("", new Blob([new Uint8Array(epub)], { type: "application/epub+zip" }));
    await fetch(`${fakes.url}/storage/v1/object/upload/sign/books/${made.upload!.path}?token=${made.upload!.token}`, { method: "PUT", body: form });
    expect(await core.prepareReaderDocCore(userClient as never, USER, made.bookId)).toMatchObject({ ok: true });
    expect(q1(`select title || '|' || author from public.books where id = '${made.bookId}'`)).toBe("The Title|An Author");
  });

  it("a given title and author cut inside an emoji or holding a NUL: created, confirmed and renamed", async () => {
    const core = await reader();
    const { bookId } = await paste(PARAGRAPH.repeat(20), { title: straddling(200, "t"), author: `${NUL}${straddling(200, "u")}` });
    expect(q1(`select author = repeat('u', 199) from public.books where id = '${bookId}'`)).toBe("t");
    expect(await core.confirmReaderImportCore(userClient as never, USER, bookId, { title: straddling(200, "c"), author: `c${NUL}` })).toEqual({ ok: true });
    const { renameBookCore } = await import("@/lib/self-mastery/book-admin");
    expect(await renameBookCore(userClient, USER, bookId, { title: straddling(200, "n"), author: `${HALF} n${NUL}` })).toEqual({ ok: true });
    expect(q1(`select title = repeat('n', 199) from public.books where id = '${bookId}'`)).toBe("t");
  });

  it("a long highlight and a long note, each cut inside an emoji, and ones with a NUL: they are saved", async () => {
    const core = await reader();
    const { bookId } = await paste(PARAGRAPH.repeat(200));
    const long = await core.createHighlightCore(userClient as never, USER, { bookId, startWord: 0, endWord: 900, text: straddling(4000, "h"), note: straddling(2000, "o") });
    expect(long).toMatchObject({ ok: true });
    expect(await core.createHighlightCore(userClient as never, USER, { bookId, startWord: 1, endWord: 2, text: `a${NUL}b ${HALF}`, note: `n${NUL}` })).toMatchObject({ ok: true });
  });
});

describe("review, explaining, trying a lesson: typed text and AI feedback", () => {
  let book: string;
  let card: string;
  let lessonId: string;
  beforeAll(async () => {
    book = "cccccccc-7777-4000-8000-000000000001";
    lessonId = "cccccccc-7777-4000-8000-000000000004";
    card = "cccccccc-7777-4000-8000-000000000005";
    psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${USER}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${USER}', true);
      insert into public.books (id, title, status) values ('${book}', 'Review book', 'ready');
      insert into public.book_sections (id, book_id, title) values ('cccccccc-7777-4000-8000-000000000002', '${book}', 's');
      insert into public.source_chunks (id, book_id, section_id, text) values ('cccccccc-7777-4000-8000-000000000003', '${book}', 'cccccccc-7777-4000-8000-000000000002', 't');
      insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, action_template, provenance_quote) values ('${lessonId}', '${book}', 'cccccccc-7777-4000-8000-000000000002', 'cccccccc-7777-4000-8000-000000000003', 'L', 'c', 'Do it', 'q');
      insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${card}', '${lessonId}', '${book}', 'free_recall', 'Q?', 'A.');
      insert into public.card_states (card_id, user_id, book_id, state) values ('${card}', '${USER}', '${book}', 'new');
      commit;`);
    psql(`update public.lessons set status = 'active', rank = 0 where id = '${lessonId}'`);
    psql(`insert into public.user_settings (user_id) values ('${USER}') on conflict do nothing`);
  });

  it("a review whose typed answer holds a NUL is saved, not lost", async () => {
    const { gradeCard } = await import("@/app/(app)/personal/self-mastery-session-actions");
    await gradeCard({ cardId: card, sessionId: null as never, rating: 3, elapsedMs: 5, answeredText: `my${NUL} answer`, confidence: null });
    expect(q1(`select answered_text from public.reviews where card_id = '${card}' order by reviewed_at desc limit 1`)).toBe("my answer");
  });

  it("a review queued on the device with a NUL in the answer and half a character in the AI's feedback is sent, not dropped", async () => {
    const queue = await import("@/lib/self-mastery/session/offline-queue");
    const { fetchCardState } = await import("@/lib/self-mastery/session/build-session");
    const { computeNextState, getScheduler, toFsrsCard, toRpcNextState } = await import("@/lib/self-mastery/fsrs-scheduler");
    const started = await userClient.rpc("start_session", { p_local_date: "2026-12-03" });
    if (started.error) throw started.error;
    const session = (Array.isArray(started.data) ? started.data[0] : started.data) as { id: string };
    const at = new Date();
    const { card: next } = computeNextState(getScheduler(0.9, undefined), toFsrsCard(await fetchCardState(userClient as never, USER, card), at), 3, at);
    const kept = new Map<string, string>();
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    const before = Number(q1(`select count(*) from public.reviews where card_id = '${card}'`));
    await queue.enqueuePendingReview(storage, { id: "r1", cardId: card, rating: 3, elapsedMs: 5, answeredText: `queued${NUL}`, aiFeedback: `good ${HALF}`, aiSuggestedRating: 3, confidence: null, nextState: toRpcNextState(next) });
    const result = await queue.replayPendingReviews(userClient as never, storage, session.id);
    expect(result.failures).toEqual([]);
    expect(Number(q1(`select count(*) from public.reviews where card_id = '${card}'`))).toBe(before + 1);
    // the same item again, as if the first reply had been lost: recognised as already saved, not saved twice and not reported as lost
    await queue.enqueuePendingReview(storage, { id: "r1", cardId: card, rating: 3, elapsedMs: 5, answeredText: `queued${NUL}`, aiFeedback: `good ${HALF}`, aiSuggestedRating: 3, confidence: null, nextState: toRpcNextState(next) });
    const again = await queue.replayPendingReviews(userClient as never, storage, session.id);
    expect(again).toMatchObject({ failures: [], recoveredLostResponses: ["r1"] });
    expect(Number(q1(`select count(*) from public.reviews where card_id = '${card}'`))).toBe(before + 1);
  });

  it("a note written after a review with a NUL in it is saved", async () => {
    const { logSelfExplanation } = await import("@/app/(app)/personal/self-mastery-session-actions");
    await logSelfExplanation({ lessonId, sessionId: null as never, prompt: "Why?", response: `because${NUL} so ${HALF}` });
    expect(q1(`select count(*) from public.self_explanations where lesson_id = '${lessonId}' and response like 'because so%'`)).toBe("1");
  });

  it("trying a lesson: a long plan cut inside an emoji and a verdict reason with a NUL are saved", async () => {
    const actions = await import("@/app/(app)/personal/promotion-actions");
    const made = await actions.promoteLesson({ lessonId, acceptedText: straddling(1000, "p") });
    expect(made).toMatchObject({ ok: true });
    if (!made.ok) return;
    expect(await actions.recordVerdict({ promotionId: made.promotionId, verdict: "abandoned", reason: `no${NUL} time` })).toEqual({ ok: true });
  });

  it("asking a connected agent for feedback with a long answer cut inside an emoji; the agent's feedback with a NUL is saved", async () => {
    const { getAnswerFeedback } = await import("@/app/(app)/personal/answer-feedback-actions");
    const { submitTeachBack } = await import("@/app/(app)/personal/teach-back-actions");
    const core = await import("@/lib/agent-jobs/core");
    expect(await getAnswerFeedback(card, straddling(2000, "f"))).toEqual({ queued: true });
    expect(await submitTeachBack(lessonId, straddling(4000, "e"))).toEqual({ outcome: "queued" });
    for (const kind of ["self_mastery.answer_feedback", "self_mastery.teach_back_grade"] as const) {
      const [job] = await core.claimAgentJobsCore(userClient, { kind });
      await core.submitAgentJobCore(userClient, USER, { id: job!.id, result: kind === "self_mastery.answer_feedback" ? { feedback: `close${NUL} ${HALF}`, suggestedRating: 3 } : { followUpQuestions: [`why ${HALF}?`], gapFeedback: `gap${NUL}` } });
    }
    expect(q1(`select count(*) from public.agent_jobs where user_id = '${USER}' and kind like 'self_mastery.%feedback' and status = 'done'`)).not.toBe("0");
  });
});

describe("a connected app", () => {
  it("registering with a long name cut inside an emoji, and a tool call whose arguments hold a NUL, both save", async () => {
    const { registerOAuthClient } = await import("@/lib/mcp/oauth");
    const made = await registerOAuthClient(service, { client_name: straddling(200, "m"), redirect_uris: ["http://localhost:9/cb"] } as never);
    expect(made).toMatchObject({ ok: true });
    const { writeAuditRow } = await import("@/lib/mcp/audit");
    const token = q1(`select id from public.mcp_access_tokens where user_id = '${USER}' limit 1`);
    await writeAuditRow(service, { userId: USER, tokenId: token, toolName: "read", operation: `q${NUL}`, args: { query: `a${NUL}b`, [straddling(80, "k")]: 1 }, outcome: "ok", resultSummary: `r ${HALF}` } as never);
  });
});
