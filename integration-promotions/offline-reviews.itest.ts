/**
 * Practice without internet saved later (card "Offline practice is saved when back online"), on a local throwaway database as TWO different people
 * (scripts/test-promotions.sh).
 *
 * REAL: the database (file 20261203001900, its row rules), PostgREST, the server action and the server's saving code with the app's scheduler.
 * FAKE: only the Next.js parts around the action (who is signed in is set here).
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { default_w } from "ts-fsrs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import { computeNextState, getScheduler, toFsrsCard, toRpcNextState } from "@/lib/self-mastery/fsrs-scheduler";
import { fetchCardState } from "@/lib/self-mastery/session/build-session";
import type { Database } from "@/lib/supabase/database.types";

type Db = SupabaseClient<Database>;
const who = { user: "", db: null as unknown as Db };
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: async () => ({ supabase: who.db, userId: who.user }) }));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-1900-0000-0000-00000000000a";
const B = "bbbbbbbb-1900-0000-0000-00000000000b";
const FILE = "supabase/migrations/20261203001900_offline_reviews.sql";
/** A's own fitted weights and retention: the next date must come from these. */
const TUNED = default_w.map((w, i) => (i === 2 ? w * 2 : i === 8 ? w + 0.4 : w));
const DAY = 86_400;

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
const psqlAs = (user: string, sql: string) => psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
const client = (claims: Record<string, string | boolean>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims as Record<string, string>)}` } }) as unknown as Db;

let dbA: Db;
let dbB: Db;
let save: typeof import("@/lib/offline/save-ratings").saveKeptRatings;
let action: typeof import("@/app/(app)/settings/offline-actions");

/** One card of one lesson of a new book, last answered `lastDays` days ago. */
function card(user: string, lastDays = 6): { id: string; book: string } {
  const [book, section, chunk, lesson, id] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  psqlAs(
    user,
    `insert into public.books (id, title, status) values ('${book}', 'Book', 'ready');
     insert into public.book_sections (id, book_id, title) values ('${section}', '${book}', 'S');
     insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${section}', 't');
     insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, provenance_quote) values ('${lesson}', '${book}', '${section}', '${chunk}', 'Idea', 'c', 'q');
     insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${id}', '${lesson}', '${book}', 'free_recall', 'Q?', 'Answer.');
     insert into public.card_states (card_id, user_id, book_id, state) values ('${id}', '${user}', '${book}', 'new')`,
  );
  psql(`update public.card_states set state = 'review', stability = 5, difficulty = 5, reps = 2, lapses = 0, learning_steps = 0, last_rating = 3,
    last_review_at = now() - interval '${lastDays} days', due_at = now() - interval '1 day' where card_id = '${id}'`);
  return { id, book };
}
/** A rating as the browser sends it: practised `ago` seconds ago, in a download made a day before that. */
const rating = (cardId: string, extra: Partial<{ id: string; rating: number; ago: number; downloadedAt: string }> = {}) => {
  const ago = extra.ago ?? 2 * DAY;
  return { id: randomUUID() as string, card: cardId, rating: 3, ago, elapsed: 4000, downloadedAt: new Date(Date.now() - (ago + DAY) * 1000).toISOString(), ...extra };
};
const reviews = (cardId: string) => Number(psql(`select count(*) from public.reviews where card_id = '${cardId}'`));
const state = (cardId: string) => psql(`select reps || '|' || lapses || '|' || state || '|' || stability || '|' || due_at || '|' || last_review_at from public.card_states where card_id = '${cardId}'`);
const total = (user: string) => Number(psql(`select coalesce((select total_reviews from public.user_stats where user_id = '${user}'), 0)`));
const outcomes = async (db: Db, user: string, list: unknown[]) => (await save(db, user, list)).results.map((r) => r.outcome);
const good = (due: Date) => ({ reps: 3, stability: 9, difficulty: 5, due_at: due.toISOString(), state: "review", learning_steps: 0 });
/** The database function called directly, as anyone with their own session can. */
const direct = (db: Db, cardId: string, at: Date, next: Record<string, unknown> = good(new Date(at.getTime() + 9 * DAY * 1000)), practice: string = randomUUID()) =>
  db.rpc("submit_offline_review", { p_practice_id: practice, p_card_id: cardId, p_rating: 3, p_elapsed_ms: 10, p_reviewed_at: at.toISOString(), p_next_state: next as never });
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@offline.test'), ('${B}', 'b@offline.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  psql(`update public.user_settings set desired_retention = 0.8 where user_id = '${A}';
    insert into public.fsrs_user_parameters (user_id, weights, trained_at, review_count_at_train) values ('${A}', '{${TUNED.join(",")}}', now(), 1000)`);
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  save = (await import("@/lib/offline/save-ratings")).saveKeptRatings;
  action = await import("@/app/(app)/settings/offline-actions");
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("practice without internet, saved later", () => {
  it("is an ordinary review at the time it was practised, with the next date computed with the person's own settings", async () => {
    const c = card(A);
    const before = (await fetchCardState(dbA, A, c.id))!;
    const counted = total(A);
    const one = rating(c.id, { ago: 2 * DAY });
    const from = Date.now();
    expect(await outcomes(dbA, A, [one])).toEqual(["saved"]);
    const [reviewedAt, practice, retention, owner, due] = psql(`select extract(epoch from r.reviewed_at), r.practice_id, r.request_retention, r.user_id, extract(epoch from s.due_at)
      from public.reviews r join public.card_states s on s.card_id = r.card_id where r.card_id = '${c.id}'`).split("|");
    expect(Math.abs(Number(reviewedAt) * 1000 - (from - 2 * DAY * 1000))).toBeLessThan(30_000);
    expect(practice).toBe(one.id);
    expect(Number(retention)).toBeCloseTo(0.8, 5);
    expect(owner).toBe(A);
    const at = new Date(Number(reviewedAt) * 1000);
    const expected = toRpcNextState(computeNextState(getScheduler(0.8, TUNED), toFsrsCard(before, at), 3, at).card);
    expect(Math.abs(Number(due) * 1000 - Date.parse(expected.due_at))).toBeLessThan(5_000);
    expect(psql(`select last_review_at = (select reviewed_at from public.reviews where card_id = '${c.id}') from public.card_states where card_id = '${c.id}'`)).toBe("t");
    expect(total(A)).toBe(counted + 1);
  });

  it("is saved once: sent again, and sent by two tabs at the same moment", async () => {
    const c = card(A);
    const one = rating(c.id);
    expect(await outcomes(dbA, A, [one])).toEqual(["saved"]);
    const after = state(c.id);
    // the answer was lost, or the page reloaded: the same entry goes again
    expect(await outcomes(dbA, A, [one])).toEqual(["already"]);
    expect(await outcomes(dbA, A, [{ ...one, ago: 10, rating: 1 }])).toEqual(["already"]);
    expect(reviews(c.id)).toBe(1);
    expect(state(c.id)).toBe(after);
    for (let i = 0; i < 6; i++) {
      const d = card(A);
      const same = rating(d.id);
      const counted = total(A);
      const both = await Promise.all([save(dbA, A, [same]), save(client({ sub: A, role: "authenticated" }), A, [same])]);
      expect(both.map((o) => o.stopped)).toEqual([null, null]);
      expect(both.flatMap((o) => o.results.map((r) => r.outcome)).sort()).toEqual(["already", "saved"]);
      expect(reviews(d.id)).toBe(1);
      expect(total(A)).toBe(counted + 1);
    }
  });

  it("the database itself refuses the same id twice, also called directly and written directly", async () => {
    const c = card(A);
    const id = randomUUID();
    const at = ago(3 * DAY);
    const both = await Promise.all([direct(dbA, c.id, at, good(ago(-DAY)), id), direct(dbA, c.id, at, good(ago(-DAY)), id)]);
    expect(both.map((r) => r.data).sort()).toEqual(["already", "saved"]);
    // a later time, the same id
    expect((await direct(dbA, c.id, ago(DAY), { ...good(ago(-DAY)), reps: 4 }, id)).data).toBe("already");
    const other = card(A);
    expect((await direct(dbA, other.id, at, good(ago(-DAY)), id)).data).toBe("already");
    expect(reviews(c.id) + reviews(other.id)).toBe(1);
    const insert = await dbA.from("reviews").insert({ card_id: other.id, rating: 3, state_after: "review", learning_steps_after: 0, request_retention: 0.9, practice_id: id } as never);
    expect(insert.error?.code).toBe("23505");
    // another person's own review may carry the same id: it is per person
    const theirs = card(B);
    expect((await direct(dbB, theirs.id, at, good(ago(-DAY)), id)).data).toBe("saved");
  });

  it("is never saved for another person", async () => {
    const mine = card(A);
    const theirs = card(B);
    const before = state(mine.id);
    // B's session sends A's kept rating
    expect(await outcomes(dbB, B, [rating(mine.id)])).toEqual(["gone"]);
    expect((await direct(dbB, mine.id, ago(DAY))).data).toBe("gone");
    who.user = B;
    who.db = dbB;
    expect(await action.saveOfflineRatings(A, [rating(mine.id)])).toEqual({ results: [], stopped: "other_person" });
    expect(await action.saveOfflineRatings(A, [rating(theirs.id)])).toEqual({ results: [], stopped: "other_person" });
    expect(reviews(mine.id) + reviews(theirs.id)).toBe(0);
    expect(state(mine.id)).toBe(before);
    expect(await action.saveOfflineRatings(B, [rating(theirs.id)])).toMatchObject({ results: [{ outcome: "saved" }], stopped: null });
    // B naming A as the person to read as gets nowhere either: the row rules go by the session
    expect(await outcomes(dbB, A, [rating(mine.id)])).not.toContain("saved");
    expect(reviews(mine.id)).toBe(0);
    const anon = await direct(new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`) as unknown as Db, mine.id, ago(DAY));
    expect(anon.error).toBeTruthy();
    const connector = await direct(client({ sub: A, role: "authenticated", ulm_connector: true }), mine.id, ago(DAY));
    // refused by the function itself (the row rules of the settings would also stop it further down)
    expect(connector.error).toMatchObject({ code: "42501", message: "submit_offline_review: not for connector sessions" });
    expect(reviews(mine.id)).toBe(0);
  });

  it("is only taken within the time bounds: not in the future, not older than the limit, not before the download", async () => {
    const c = card(A, 60);
    for (const [at, want] of [[ago(-3600), "bad_time"], [ago(-30), "bad_time"], [ago(32 * DAY), "bad_time"]] as const) expect((await direct(dbA, c.id, at)).data).toBe(want);
    expect(await outcomes(dbA, A, [rating(c.id, { ago: -3600 }), rating(c.id, { ago: 30 * DAY + 60 }), rating(c.id, { ago: DAY, downloadedAt: ago(3600).toISOString() })])).toEqual(["too_old", "bad_time", "bad_time"]);
    expect(reviews(c.id)).toBe(0);
    // a browser clock a little behind the server's: counted as now, never later
    expect(await outcomes(dbA, A, [rating(c.id, { ago: -120 })])).toEqual(["saved"]);
    expect(psql(`select reviewed_at <= now() from public.reviews where card_id = '${c.id}'`)).toBe("t");
    const old = card(A, 60);
    expect(await outcomes(dbA, A, [rating(old.id, { ago: 29 * DAY })])).toEqual(["saved"]);
    const edge = card(A, 60);
    expect((await direct(dbA, edge.id, ago(30 * DAY), good(ago(-DAY)))).data).toBe("saved");
  });

  it("never overwrites a newer review; a review between the download and the practice doesn't block", async () => {
    // reviewed elsewhere AFTER the practice
    const c = card(A, 1);
    const before = state(c.id);
    expect(await outcomes(dbA, A, [rating(c.id, { ago: 2 * DAY })])).toEqual(["reviewed_since"]);
    expect((await direct(dbA, c.id, ago(2 * DAY))).data).toBe("reviewed_since");
    const last = psql(`select to_char(last_review_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') from public.card_states where card_id = '${c.id}'`);
    const same = await dbA.rpc("submit_offline_review", { p_practice_id: randomUUID(), p_card_id: c.id, p_rating: 3, p_elapsed_ms: 1, p_reviewed_at: last, p_next_state: good(ago(-DAY)) as never });
    expect(same.data).toBe("reviewed_since");
    expect(state(c.id)).toBe(before);
    expect(reviews(c.id)).toBe(0);
    // downloaded 5 days ago, reviewed online 3 days ago, practised offline 1 day ago
    const d = card(A, 3);
    expect(await outcomes(dbA, A, [rating(d.id, { ago: DAY, downloadedAt: ago(5 * DAY).toISOString() })])).toEqual(["saved"]);
    // two kept ratings of one card, sent newest first: both go, oldest first
    const e = card(A, 9);
    expect((await outcomes(dbA, A, [rating(e.id, { ago: DAY, rating: 4 }), rating(e.id, { ago: 3 * DAY, rating: 1 })]))).toEqual(["saved", "saved"]);
    expect(psql(`select string_agg(rating::text, ',' order by reviewed_at) from public.reviews where card_id = '${e.id}'`)).toBe("1,4");
    expect(state(e.id).split("|").slice(0, 2)).toEqual(["4", "1"]);
  });

  it("a paused or deleted card and a book in the bin: said, nothing written; one saved before stays 'already'", async () => {
    const paused = card(A);
    const binned = card(A);
    const deleted = card(A);
    const done = card(A);
    const one = rating(done.id);
    expect(await outcomes(dbA, A, [one])).toEqual(["saved"]);
    psql(`update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id in ('${paused.id}', '${done.id}')`);
    psql(`update public.books set deleted_at = now() where id = '${binned.book}'`);
    psql(`delete from public.cards where id = '${deleted.id}'`);
    expect(await outcomes(dbA, A, [rating(paused.id)])).toEqual(["paused"]);
    expect(await outcomes(dbA, A, [rating(binned.id)])).toEqual(["gone"]);
    expect(await outcomes(dbA, A, [rating(deleted.id)])).toEqual(["gone"]);
    expect((await direct(dbA, paused.id, ago(DAY))).data).toBe("paused");
    expect((await direct(dbA, binned.id, ago(DAY))).data).toBe("gone");
    expect(await outcomes(dbA, A, [one])).toEqual(["already"]);
    expect(reviews(paused.id) + reviews(binned.id) + reviews(deleted.id)).toBe(0);
    expect(reviews(done.id)).toBe(1);
  });

  it("the database holds the same rules for the numbers as for any review", async () => {
    const c = card(A);
    const at = ago(DAY);
    const bad: Record<string, unknown>[] = [{ reps: 4 }, { reps: 2 }, { stability: 0 }, { due_at: at.toISOString() }, { due_at: ago(2 * DAY).toISOString() }, { learning_steps: null }, { state: null }];
    for (const change of bad) expect((await direct(dbA, c.id, at, { ...good(ago(-DAY)), ...change })).error, JSON.stringify(change)).toBeTruthy();
    expect((await dbA.rpc("submit_offline_review", { p_practice_id: randomUUID(), p_card_id: c.id, p_rating: 5, p_elapsed_ms: 1, p_reviewed_at: at.toISOString(), p_next_state: good(ago(-DAY)) as never })).error).toBeTruthy();
    expect(reviews(c.id)).toBe(0);
    // already due again by now: allowed, the practice was a while ago
    expect((await direct(dbA, c.id, ago(3 * DAY), good(ago(2 * DAY)))).data).toBe("saved");
  });

  it("before the database file is applied the ratings stay; applying it twice changes nothing", async () => {
    const c = card(A);
    const reload = async () => {
      psql("notify pgrst, 'reload schema'");
      await new Promise((r) => setTimeout(r, 2500));
    };
    psql("alter function public.submit_offline_review(uuid, uuid, smallint, integer, timestamptz, jsonb) rename to submit_offline_review_away");
    await reload();
    expect(await save(dbA, A, [rating(c.id)])).toEqual({ results: [], stopped: "not_set_up" });
    psql("alter function public.submit_offline_review_away(uuid, uuid, smallint, integer, timestamptz, jsonb) rename to submit_offline_review; alter table public.reviews rename column practice_id to practice_id_away");
    await reload();
    expect(await save(dbA, A, [rating(c.id)])).toEqual({ results: [], stopped: "not_set_up" });
    psql("alter table public.reviews rename column practice_id_away to practice_id");
    const rows = psql(`select count(*) from public.reviews where user_id = '${A}'`);
    for (let i = 0; i < 2; i++) execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(FILE, "utf8"), stdio: ["pipe", "pipe", "pipe"] });
    expect(psql(`select count(*) from public.reviews where user_id = '${A}'`)).toBe(rows);
    await reload();
    expect(await outcomes(dbA, A, [rating(c.id)])).toEqual(["saved"]);
  });
});
