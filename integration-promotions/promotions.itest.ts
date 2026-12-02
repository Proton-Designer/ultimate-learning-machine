/**
 * "Try a lesson" on a local throwaway database, as TWO different people (scripts/test-promotions.sh).
 *
 * REAL: the database (both migrations, row security, the verdict log's triggers), PostgREST, and the app's own write and read code
 * (lib/promotions/actions-core.ts, read-core.ts) called with each person's own database client. Nothing is faked.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-3333-0000-0000-00000000000a";
const B = "bbbbbbbb-3333-0000-0000-00000000000b";
const BOOK = "a1000000-3333-4000-8000-000000000001";
const HIDDEN_BOOK = "a1000000-3333-4000-8000-000000000002";
const L1 = "a4000000-3333-4000-8000-000000000001"; // a lesson of A's visible book
const L2 = "a4000000-3333-4000-8000-000000000002"; // a second lesson of the same book
const L_HIDDEN = "a4000000-3333-4000-8000-000000000003"; // a lesson of A's hidden book
const NOW = new Date("2026-12-03T04:30:00.000Z"); // the 2nd of December in Chicago
const TZ = "America/Chicago";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
}

let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let core: typeof import("@/lib/promotions/actions-core");
let read: typeof import("@/lib/promotions/read-core");

/** SQL run as one person (row security applies, their id is the caller), like the app's own client would. */
function psqlAs(id: string, sql: string): string {
  return psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${id}', true); ${sql}; commit;`);
}
// PostgREST is reached directly (no gateway), so the table API client is used: the cores only use .from() and .rpc().
const asPerson = (id: string) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, { sub: id, role: "authenticated" })}` } }) as unknown as SupabaseClient<Database>;
const rows = (sql: string) => Number(psql(sql));
const refused = async (p: Promise<unknown>) => (await p.then(() => null, (e: Error) => e.message)) ?? "(not refused)";

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-promotions.sh").not.toBe("");
  core = await import("@/lib/promotions/actions-core");
  read = await import("@/lib/promotions/read-core");
  psql(`insert into auth.users (id, aud, role, email) values ('${A}', 'authenticated', 'authenticated', 'pa@test.invalid'), ('${B}', 'authenticated', 'authenticated', 'pb@test.invalid')`);
  for (const [book, title, lesson, sec, chunk] of [[BOOK, "Visible book", L1, "a2000000-3333-4000-8000-000000000001", "a3000000-3333-4000-8000-000000000001"], [HIDDEN_BOOK, "Hidden book", L_HIDDEN, "a2000000-3333-4000-8000-000000000002", "a3000000-3333-4000-8000-000000000002"]] as const) {
    psqlAs(A, `insert into public.books (id, title) values ('${book}', '${title}');
          insert into public.book_sections (id, book_id, title) values ('${sec}', '${book}', 'S');
          insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${sec}', 'text');
          insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote, action_template) values ('${lesson}', '${book}', '${sec}', '${chunk}', 'Lesson ${lesson.slice(-1)}', 'q', 'Do the thing')`);
  }
  psqlAs(A, `insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote, action_template) select '${L2}', '${BOOK}', section_id, source_chunk_id, 'Lesson two', 'q', 'Another thing' from public.lessons where id = '${L1}'`);
  psql(`update public.books set deleted_at = now() where id = '${HIDDEN_BOOK}'`);
  dbA = asPerson(A);
  dbB = asPerson(B);
});
afterAll(() => {
  // a person who has answered a check-in can only leave through the account purge (the verdict log refuses a plain delete)
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("starting to try a lesson, as two people", () => {

  let promotionId = "";

  it("A starts trying a lesson: the check-in is 3 days on at local midnight in A's time zone (not the table's 30-day default)", async () => {
    const r = await core.promoteLessonCore(dbA, A, TZ, { lessonId: L1, acceptedText: "  Ten minutes of recall after lunch  " }, NOW);
    promotionId = r.promotionId;
    expect(psql(`select accepted_text, to_char(verdict_due_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') from public.lesson_promotions where id = '${promotionId}'`)).toBe("Ten minutes of recall after lunch|2026-12-05T06:00:00Z");
    expect(psql(`select user_id from public.lesson_promotions where id = '${promotionId}'`)).toBe(A);
    expect(psql(`select count(*) from public.lesson_promotions where verdict_due_at > now() + interval '20 days'`)).toBe("0");
  });

  it("a second promotion of the same lesson is refused in plain words (one active per lesson)", async () => {
    expect(await refused(core.promoteLessonCore(dbA, A, TZ, { lessonId: L1, acceptedText: "again" }, NOW))).toBe("You're already trying this lesson. Give that run its answer first.");
    expect(rows(`select count(*) from public.lesson_promotions where lesson_id = '${L1}'`)).toBe(1);
  });

  it("B cannot try A's lesson: it is not there for B, and nothing is written for B", async () => {
    expect(await refused(core.promoteLessonCore(dbB, B, TZ, { lessonId: L2, acceptedText: "mine now" }, NOW))).toMatch(/isn't there any more/);
    expect(rows(`select count(*) from public.lesson_promotions where user_id = '${B}'`)).toBe(0);
    // even handing the database A's lesson with B's own id is refused by the database (the lesson belongs to A)
    const forged = await dbB.from("lesson_promotions").insert({ user_id: B, lesson_id: L2, accepted_text: "forged" });
    expect(forged.error).not.toBeNull();
    expect(rows(`select count(*) from public.lesson_promotions where lesson_id = '${L2}'`)).toBe(0);
  });

  it("A HIDDEN BOOK: no promotion can be started from a lesson of a hidden book (the book is gone from the person's view, so its lessons are not there)", async () => {
    // the book's row rule already hides a hidden book from its owner: the lesson is found only through the book, so it is not found
    expect(await refused(core.promoteLessonCore(dbA, A, TZ, { lessonId: L_HIDDEN, acceptedText: "x" }, NOW))).toMatch(/isn't there any more/);
    expect(rows(`select count(*) from public.lesson_promotions where lesson_id = '${L_HIDDEN}'`)).toBe(0);
  });

  it("B sees none of A's promotions, and cannot change or remove one", async () => {
    expect((await dbB.from("lesson_promotions").select("id")).data).toEqual([]);
    await dbB.from("lesson_promotions").update({ accepted_text: "defaced" }).eq("id", promotionId);
    await dbB.from("lesson_promotions").delete().eq("id", promotionId);
    expect(psql(`select accepted_text from public.lesson_promotions where id = '${promotionId}'`)).toBe("Ten minutes of recall after lunch");
  });

  it("the book page's read: A sees the active promotion of the lesson, with the check-in day in A's time zone; B sees nothing", async () => {
    expect(await read.getActivePromotionsByBookCore(dbA, A, TZ, [L1, L2])).toEqual({ [L1]: { id: promotionId, acceptedText: "Ten minutes of recall after lunch", dueLabel: "Saturday, December 5" } });
    expect(await read.getActivePromotionsByBookCore(dbB, B, TZ, [L1, L2])).toEqual({});
  });
});

describe("saying whether it worked, as two people", () => {
  let promotionId = "";
  it("setup: A tries the second lesson", async () => {
    promotionId = (await core.promoteLessonCore(dbA, A, TZ, { lessonId: L2, acceptedText: "Second thing" }, NOW)).promotionId;
    expect(promotionId).not.toBe("");
  });

  it("B cannot answer for A: the promotion is not there for B and no verdict is written", async () => {
    expect(await refused(core.recordVerdictCore(dbB, B, { promotionId, verdict: "adopted", reason: "" }))).toMatch(/isn't there any more/);
    expect(rows(`select count(*) from public.lesson_verdicts where promotion_id = '${promotionId}'`)).toBe(0);
    const forged = await dbB.from("lesson_verdicts").insert({ user_id: B, promotion_id: promotionId, verdict: "adopted" });
    expect(forged.error).not.toBeNull();
    expect(rows(`select count(*) from public.lesson_verdicts where promotion_id = '${promotionId}'`)).toBe(0);
  });

  it("'didn't stick' without a reason is refused by the app, and by the database if the app were bypassed", async () => {
    expect(await refused(core.recordVerdictCore(dbA, A, { promotionId, verdict: "abandoned", reason: "  " }))).toMatch(/Say what didn't work/);
    const raw = await dbA.from("lesson_verdicts").insert({ user_id: A, promotion_id: promotionId, verdict: "abandoned" });
    expect(raw.error?.code).toBe("23514");
    expect(rows(`select count(*) from public.lesson_verdicts where promotion_id = '${promotionId}'`)).toBe(0);
  });

  it("'still testing' is saved and the promotion stays active", async () => {
    await core.recordVerdictCore(dbA, A, { promotionId, verdict: "still_testing", reason: "" });
    expect(psql(`select retired_at is null from public.lesson_promotions where id = '${promotionId}'`)).toBe("t");
    expect(rows(`select count(*) from public.lesson_verdicts where promotion_id = '${promotionId}' and verdict = 'still_testing'`)).toBe(1);
  });

  it("a final answer ends the promotion; a second answer is refused plainly; a saved verdict can't be changed or removed (the table refuses it)", async () => {
    await core.recordVerdictCore(dbA, A, { promotionId, verdict: "adopted", reason: "" });
    expect(psql(`select retired_at is not null from public.lesson_promotions where id = '${promotionId}'`)).toBe("t");
    expect(await refused(core.recordVerdictCore(dbA, A, { promotionId, verdict: "still_testing", reason: "" }))).toBe(core.ALREADY_ANSWERED);
    // the database's own rule, without the app's read in front of it
    const raw = await dbA.from("lesson_verdicts").insert({ user_id: A, promotion_id: promotionId, verdict: "abandoned", reason: "changed my mind" });
    expect(raw.error?.code).toBe("55000");
    // the table refuses to change or remove a saved verdict, even for its owner
    const upd = await dbA.from("lesson_verdicts").update({ verdict: "abandoned", reason: "x" }).eq("promotion_id", promotionId);
    const del = await dbA.from("lesson_verdicts").delete().eq("promotion_id", promotionId);
    expect(`${upd.error?.message} ${del.error?.message}`).toMatch(/append-only/);
    expect(psql(`select string_agg(verdict::text, ',' order by verdict_at) from public.lesson_verdicts where promotion_id = '${promotionId}'`)).toBe("still_testing,adopted");
  });
});

describe("check-ins that are due, as two people", () => {
  const LATER = new Date("2026-12-20T18:00:00.000Z");
  it("setup: A tries a lesson of the visible book and a lesson of the (still hidden) book was never promotable", async () => {
    // L1 already has an active promotion due 2026-12-05; B has nothing
    expect(rows(`select count(*) from public.lesson_promotions where user_id = '${A}' and retired_at is null`)).toBe(1);
  });

  it("A's due check-in is listed (with the lesson title); before it is due, nothing; B never sees it", async () => {
    expect(await read.getDueCheckInsCore(dbA, A, TZ, new Date("2026-12-04T12:00:00Z"))).toEqual([]); // the 4th: not due yet
    const due = await read.getDueCheckInsCore(dbA, A, TZ, LATER);
    expect(due.map((d) => [d.lessonTitle, d.acceptedText])).toEqual([["Lesson 1", "Ten minutes of recall after lunch"]]);
    expect(await read.getDueCheckInsCore(dbB, B, TZ, LATER)).toEqual([]);
  });

  it("HIDDEN BOOKS: hiding the book removes its check-in; restoring brings it back", async () => {
    psql(`update public.books set deleted_at = now() where id = '${BOOK}'`);
    expect(await read.getDueCheckInsCore(dbA, A, TZ, LATER)).toEqual([]);
    psql(`update public.books set deleted_at = null where id = '${BOOK}'`);
    expect(await read.getDueCheckInsCore(dbA, A, TZ, LATER)).toHaveLength(1);
  });

  it("'still testing' answered today: not asked again until 3 days have passed, then it comes back", async () => {
    const promotion = psql(`select id from public.lesson_promotions where lesson_id = '${L1}'`);
    psqlAs(A, `insert into public.lesson_verdicts (promotion_id, verdict, verdict_at) values ('${promotion}', 'still_testing', '2026-12-20T15:00:00Z')`);
    expect(await read.getDueCheckInsCore(dbA, A, TZ, LATER)).toEqual([]);
    const back = await read.getDueCheckInsCore(dbA, A, TZ, new Date("2026-12-23T18:00:00.000Z"));
    expect(back).toHaveLength(1);
    expect(back[0]!.timesDeferred).toBe(1);
  });
});
