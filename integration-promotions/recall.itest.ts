/**
 * Free recall of a book (card F11, database file 20261203000600) on a local throwaway database, as TWO different people, a connector session and a
 * signed-out visitor (scripts/test-promotions.sh).
 *
 * REAL: the database (save_recall, row rules, column rights, foreign keys, limits), PostgREST and the app's own reading and writing code, each called with
 * that caller's own database client. Faked: only the AI call behind "suggest the groups" (what is sent to it is looked at).
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import { MAX_WRITTEN_CHARS } from "@/lib/self-mastery/recall/rules";
import type { Database } from "@/lib/supabase/database.types";

const sent: { user: string; text: string }[] = [];
vi.mock("@/lib/ai/gateway", () => ({
  gatewayChat: async (_c: unknown, user: string, _f: string, messages: { content: string }[]) => {
    sent.push({ user, text: messages[1]!.content });
    return { ok: true, content: '{"ideas":[{"n":1,"group":"remembered"},{"n":2,"group":"missed"}]}' };
  },
}));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-7777-0000-0000-00000000000a";
const B = "bbbbbbbb-7777-0000-0000-00000000000b";
const FILE = "supabase/migrations/20261203000600_book_recalls.sql";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
const claimsOf = (user: string) => `set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true)`;
const psqlAs = (user: string, sql: string) => psql(`begin; ${claimsOf(user)}; ${sql}; commit;`);
/** Runs one statement as this person and keeps its transaction OPEN for a few seconds, so that a second caller really arrives while the first is saving. */
function holdingAs(user: string, sql: string): { holding: Promise<void>; done: Promise<string> } {
  const mark = `held_${randomUUID().slice(0, 8)}`;
  const child = spawn("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1"], { stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => (out += String(d)));
  child.stderr.on("data", (d) => (err += String(d)));
  const done = new Promise<string>((resolve, reject) => child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(err)))));
  child.stdin.end(`begin; ${claimsOf(user)};\n${sql};\nselect pg_sleep(3) as ${mark};\ncommit;\n`);
  const holding = (async () => {
    for (let i = 0; i < 100; i++) {
      if (psql(`select count(*) from pg_stat_activity where wait_event = 'PgSleep' and query like '%${mark}%'`) === "1") return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`the held transaction never got there: ${err}`);
  })();
  return { holding, done };
}
const client = (claims: Record<string, string>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;

let server: SupabaseClient<Database>;
let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let connectorA: SupabaseClient<Database>;
let anon: SupabaseClient<Database>;
let store: typeof import("@/lib/self-mastery/recall/store");
let suggest: typeof import("@/lib/self-mastery/recall/suggest");

let rank = 0;
/** A lesson with one card, never answered. The book lists lessons by rank: each new one comes after the earlier ones. */
function lesson(user: string, book: string, status: "active" | "archived" = "active", place = ++rank): { id: string; card: string; title: string } {
  const [section, chunk, id, card] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const title = `Idea at ${place}`;
  psqlAs(
    user,
    `insert into public.book_sections (id, book_id, title) values ('${section}', '${book}', 'S');
     insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${section}', 't');
     insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, provenance_quote) values ('${id}', '${book}', '${section}', '${chunk}', '${title}', 'Claim ${place}', 'q');
     insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${card}', '${id}', '${book}', 'free_recall', 'Q?', 'A.');
     insert into public.card_states (card_id, user_id, book_id, state) values ('${card}', '${user}', '${book}', 'new')`,
  );
  psql(`update public.lessons set status = '${status}', rank = ${place} where id = '${id}'`);
  return { id, card, title };
}
function book(user: string, ideas = 0) {
  const id = randomUUID();
  psqlAs(user, `insert into public.books (id, title, status) values ('${id}', 'Book', 'ready')`);
  return { id, lessons: Array.from({ length: ideas }, () => lesson(user, id)) };
}
const save = (db: SupabaseClient<Database>, bookId: string, recallId: string, written = "from memory") => store.saveRecall(db, bookId, recallId, written);
const held = (user: string, recallId: string) =>
  psql(`select coalesce((select written from public.book_recalls where user_id = '${user}' and id = '${recallId}'), '-') || '|' || (select count(*) from public.book_recall_ideas where user_id = '${user}' and recall_id = '${recallId}')`);
const total = (user: string) => psql(`select (select count(*) from public.book_recalls where user_id = '${user}') || ':' || (select count(*) from public.book_recall_ideas where user_id = '${user}')`);
const schedule = (user: string) =>
  psql(`select (select coalesce(string_agg(card_id::text || state || reps || coalesce(due_at::text, '') || coalesce(last_review_at::text, ''), ',' order by card_id), '') from public.card_states where user_id = '${user}') || '#' || (select count(*) from public.reviews where user_id = '${user}')`);

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@recall.test'), ('${B}', 'b@recall.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  connectorA = client({ sub: A, role: "authenticated", ulm_connector: "true" });
  anon = client({ role: "anon" });
  server = client({ role: "service_role" });
  store = await import("@/lib/self-mastery/recall/store");
  suggest = await import("@/lib/self-mastery/recall/suggest");
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("saving a recall", () => {
  it("holds the text and the book's active ideas of that moment, in the book's order, none marked", async () => {
    const b = book(A);
    const second = lesson(A, b.id, "active", 902);
    const first = lesson(A, b.id, "active", 901);
    lesson(A, b.id, "archived", 900);
    book(A, 2); // another book of the same person
    expect(await store.loadRecallBook(dbA, A, b.id)).toEqual({ bookId: b.id, bookTitle: "Book", available: true, ideas: 2, past: [] });
    const id = randomUUID();
    expect(await save(dbA, b.id, id, "line one\nline two 😀")).toBe("saved");
    const found = (await store.loadRecall(dbA, A, b.id, id))!;
    expect(found.written).toBe("line one\nline two 😀");
    expect(found.ideas).toEqual([
      { lessonId: first.id, title: first.title, claim: "Claim 901", mark: null },
      { lessonId: second.id, title: second.title, claim: "Claim 902", mark: null },
    ]);
    const listed = (await store.loadRecallBook(dbA, A, b.id))!.past;
    expect(listed.map((p) => [p.id, p.counts])).toEqual([[id, { total: 2, remembered: 0, partly: 0, missed: 0, unmarked: 2 }]]);
    expect(Math.abs(Date.now() - Date.parse(listed[0]!.madeAt))).toBeLessThan(60_000);
  });

  it("the same id again replaces the text until an idea is marked, then keeps it; there is only ever one", async () => {
    const b = book(A, 3);
    const id = randomUUID();
    expect(await save(dbA, b.id, id, "first")).toBe("saved");
    expect(await save(dbA, b.id, id, "second")).toBe("replaced");
    expect(held(A, id)).toBe("second|3");
    await store.setMark(dbA, A, id, b.lessons[0]!.id, "partly");
    expect(await save(dbA, b.id, id, "third")).toBe("kept");
    expect(held(A, id)).toBe("second|3");
    expect((await store.loadRecall(dbA, A, b.id, id))!.ideas[0]!.mark).toBe("partly");
    expect(psql(`select count(*) from public.book_recalls where book_id = '${b.id}'`)).toBe("1");
    // the same id cannot be moved to another book
    const other = book(A, 1);
    await expect(save(dbA, other.id, id)).rejects.toMatchObject({ message: expect.stringContaining("another book") });
    expect(held(A, id)).toBe("second|3");
  });

  it("two presses at the very same moment save it once", async () => {
    const b = book(A, 2);
    const id = randomUUID();
    const one = holdingAs(A, `select public.save_recall('${id}', '${b.id}', 'one')`);
    await one.holding;
    const two = save(dbA, b.id, id, "two");
    await expect(two).resolves.toBe("replaced");
    expect(await one.done).toContain("saved");
    expect(held(A, id)).toBe("two|2");
  });

  it("nothing for another's, binned or unfinished book, or one with no ideas: no row is left", async () => {
    const theirs = book(B, 2);
    const binned = book(A, 2);
    const busy = book(A, 2);
    const empty = book(A);
    lesson(A, empty.id, "archived");
    psql(`update public.books set deleted_at = now() where id = '${binned.id}'; update public.books set status = 'processing' where id = '${busy.id}'`);
    const before = total(A);
    for (const [b, outcome] of [[theirs, "no_book"], [binned, "no_book"], [busy, "no_book"], [empty, "no_ideas"]] as const) expect(await save(dbA, b.id, randomUUID()), outcome).toBe(outcome);
    expect(total(A)).toBe(before);
    // the row rules hide a binned book from its owner too; the function holds the rule itself, shown by calling it where no row rule applies
    const asOwnerWithoutRowRules = (bookId: string) => () => psql(`begin; select set_config('request.jwt.claims', '{"sub":"${A}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${A}', true); select public.save_recall('${randomUUID()}', '${bookId}', 'x'); rollback;`);
    for (const wrong of [binned, busy, theirs]) expect(asOwnerWithoutRowRules(wrong.id)).toThrow(/book not available/);
    const fine = book(A, 1);
    expect(asOwnerWithoutRowRules(fine.id)()).toContain("saved");
    expect(total(A)).toBe(before);
    expect(await store.loadRecallBook(dbA, A, binned.id)).toBeNull();
    expect(await store.loadRecallBook(dbA, A, busy.id)).toBeNull();
    expect(await store.loadRecallBook(dbA, A, empty.id)).toMatchObject({ ideas: 0 });
  });

  it("the database holds the text's limits itself", async () => {
    const b = book(A, 1);
    for (const bad of ["", " \n\t\r ", "x".repeat(MAX_WRITTEN_CHARS + 1)]) {
      const id = randomUUID();
      await expect(save(dbA, b.id, id, bad)).rejects.toMatchObject({ code: "23514" });
      expect(held(A, id)).toBe("-|0");
    }
    const longest = randomUUID();
    expect(await save(dbA, b.id, longest, store.asWritten("😀".repeat(MAX_WRITTEN_CHARS)))).toBe("saved");
    expect(await save(dbA, b.id, longest, "y".repeat(MAX_WRITTEN_CHARS))).toBe("replaced");
  });

  it("is not a review: saving and marking change no card, no review date and write no review", async () => {
    const b = book(A, 3);
    psql(`update public.card_states set state = 'review', reps = 2, stability = 5, difficulty = 5, last_rating = 3, last_review_at = now() - interval '3 days', due_at = now() + interval '2 days' where card_id = '${b.lessons[0]!.card}'`);
    const before = schedule(A);
    const id = randomUUID();
    await save(dbA, b.id, id);
    for (const [i, mark] of (["remembered", "partly", "missed"] as const).entries()) await store.setMark(dbA, A, id, b.lessons[i]!.id, mark);
    expect(schedule(A)).toBe(before);
  });
});

describe("marking, and the dates", () => {
  it("each mark is saved and can be taken off; older recalls of the book are counted by their own marks, newest first", async () => {
    const b = book(A, 4);
    const [older, newer] = [randomUUID(), randomUUID()];
    await save(dbA, b.id, older);
    psql(`update public.book_recalls set made_at = now() - interval '30 days' where id = '${older}'`);
    await save(dbA, b.id, newer);
    await store.setMark(dbA, A, older, b.lessons[0]!.id, "remembered");
    for (const l of b.lessons.slice(0, 3)) await store.setMark(dbA, A, newer, l.id, "remembered");
    await store.setMark(dbA, A, newer, b.lessons[3]!.id, "missed");
    await store.setMark(dbA, A, newer, b.lessons[2]!.id, null);
    expect((await store.loadRecallBook(dbA, A, b.id))!.past.map((p) => [p.id, p.counts.remembered, p.counts.total])).toEqual([[newer, 2, 4], [older, 1, 4]]);
    await expect(store.setMark(dbA, A, newer, book(A, 1).lessons[0]!.id, "missed")).rejects.toThrow("no such idea");
    expect((await dbA.from("book_recall_ideas").update({ mark: "perfect" }).eq("recall_id", newer)).error?.code).toBe("23514");
  });

  it("accepting a suggestion marks an unmarked idea, and never writes over a mark saved meanwhile", async () => {
    const b = book(A, 2);
    const id = randomUUID();
    await save(dbA, b.id, id);
    const mark = (l: number) => psql(`select coalesce(mark, '-') from public.book_recall_ideas where recall_id = '${id}' and lesson_id = '${b.lessons[l]!.id}'`);
    expect(await store.setMarkIfUnmarked(dbA, A, id, b.lessons[0]!.id, "partly")).toBe("partly");
    expect(mark(0)).toBe("partly");
    await store.setMark(dbA, A, id, b.lessons[1]!.id, "missed");
    expect(await store.setMarkIfUnmarked(dbA, A, id, b.lessons[1]!.id, "remembered")).toBe("missed");
    expect(mark(1)).toBe("missed");
    await expect(store.setMarkIfUnmarked(dbB, B, id, b.lessons[0]!.id, "missed")).rejects.toThrow("not saved");
    expect(mark(0)).toBe("partly");
  });

  it("only a recall's text and an idea's mark can be changed", async () => {
    const b = book(A, 2);
    const id = randomUUID();
    await save(dbA, b.id, id);
    expect((await dbA.from("book_recalls").update({ made_at: "2020-01-01T00:00:00Z" }).eq("id", id)).error?.code).toBe("42501");
    expect((await dbA.from("book_recalls").update({ book_id: book(A, 1).id }).eq("id", id)).error?.code).toBe("42501");
    expect((await dbA.from("book_recall_ideas").update({ lesson_id: b.lessons[1]!.id }).eq("recall_id", id).eq("lesson_id", b.lessons[0]!.id)).error?.code).toBe("42501");
  });
});

describe("two people", () => {
  it("see, change and delete nothing of each other", async () => {
    const mine = book(A, 2);
    const id = randomUUID();
    await save(dbA, mine.id, id, "A's own words");
    await store.setMark(dbA, A, id, mine.lessons[0]!.id, "remembered");
    expect(await store.loadRecallBook(dbB, B, mine.id)).toBeNull();
    expect(await store.loadRecallBook(dbB, A, mine.id)).toBeNull();
    expect(await store.loadRecall(dbB, A, mine.id, id)).toBeNull();
    for (const table of ["book_recalls", "book_recall_ideas"] as const) {
      const read = await dbB.from(table).select("user_id").eq("user_id", A);
      expect([read.error, read.data]).toEqual([null, []]);
    }
    await expect(store.setMark(dbB, A, id, mine.lessons[0]!.id, "missed")).rejects.toThrow("no such idea");
    await dbB.from("book_recalls").update({ written: "B was here" }).eq("id", id);
    await dbB.from("book_recalls").delete().eq("id", id);
    await dbB.from("book_recall_ideas").delete().eq("recall_id", id);
    expect(held(A, id)).toBe("A's own words|2");
    expect(psql(`select mark from public.book_recall_ideas where recall_id = '${id}' and lesson_id = '${mine.lessons[0]!.id}'`)).toBe("remembered");
    expect((await dbB.from("book_recalls").insert({ user_id: A, id: randomUUID(), book_id: mine.id, written: "x" })).error?.code).toBe("42501");
    expect((await dbB.from("book_recall_ideas").insert({ user_id: A, recall_id: id, lesson_id: lesson(A, mine.id).id })).error?.code).toBe("42501");
    expect((await dbB.from("book_recalls").insert({ user_id: B, id: randomUUID(), book_id: mine.id, written: "x" })).error?.code).toBe("23503");
    // the same id made on another device by another person is that person's own, separate recall
    const theirs = book(B, 1);
    expect(await save(dbB, theirs.id, id, "B's own words")).toBe("saved");
    expect([held(A, id), held(B, id)]).toEqual(["A's own words|2", "B's own words|1"]);
  });

  it("even the server key cannot mix them", async () => {
    const mine = book(A, 2);
    const theirs = book(B, 2);
    const [id, theirId] = [randomUUID(), randomUUID()];
    await save(dbA, mine.id, id);
    await save(dbB, theirs.id, theirId);
    expect((await server.from("book_recalls").insert({ user_id: A, id: randomUUID(), book_id: theirs.id, written: "x" })).error?.code).toBe("23503");
    psql(`delete from public.book_recall_ideas where recall_id in ('${id}', '${theirId}')`);
    const row = { user_id: A, recall_id: id, lesson_id: mine.lessons[0]!.id };
    for (const wrong of [{ recall_id: theirId }, { lesson_id: theirs.lessons[0]!.id }]) {
      expect((await server.from("book_recall_ideas").insert({ ...row, ...wrong })).error?.code, JSON.stringify(wrong)).toBe("23503");
    }
    expect((await server.from("book_recall_ideas").insert(row)).error).toBeNull();
  });

  it("a connected app can neither read nor change; a signed-out visitor has no rights", async () => {
    const b = book(A, 2);
    const id = randomUUID();
    await save(dbA, b.id, id, "private");
    const before = total(A);
    for (const table of ["book_recalls", "book_recall_ideas"] as const) {
      const read = await connectorA.from(table).select("user_id");
      expect([read.error, read.data], table).toEqual([null, []]);
      expect((await anon.from(table).select("user_id")).error?.code, table).toBe("42501");
    }
    expect((await connectorA.rpc("save_recall", { p_id: randomUUID(), p_book_id: b.id, p_written: "by an app" })).error?.code).toBe("42501");
    expect((await connectorA.rpc("save_recall", { p_id: id, p_book_id: b.id, p_written: "by an app" })).error?.code).toBe("42501");
    expect((await connectorA.from("book_recalls").insert({ user_id: A, id: randomUUID(), book_id: b.id, written: "by an app" })).error?.code).toBe("42501");
    // nor add an idea row: one is taken away first (the person may), so that only the app's own rule stands in the way
    psqlAs(A, `delete from public.book_recall_ideas where recall_id = '${id}' and lesson_id = '${b.lessons[1]!.id}'`);
    expect((await connectorA.from("book_recall_ideas").insert({ user_id: A, recall_id: id, lesson_id: b.lessons[1]!.id })).error?.code).toBe("42501");
    expect(psql(`select count(*) from public.book_recall_ideas where recall_id = '${id}'`)).toBe("1");
    psqlAs(A, `insert into public.book_recall_ideas (user_id, recall_id, lesson_id) values ('${A}', '${id}', '${b.lessons[1]!.id}')`);
    await connectorA.from("book_recalls").update({ written: "by an app" }).eq("id", id);
    await connectorA.from("book_recall_ideas").update({ mark: "remembered" }).eq("recall_id", id);
    await connectorA.from("book_recalls").delete().eq("id", id);
    expect(total(A)).toBe(before);
    expect(held(A, id)).toBe("private|2");
    expect(psql(`select count(*) from public.book_recall_ideas where recall_id = '${id}' and mark is not null`)).toBe("0");
    expect((await anon.rpc("save_recall", { p_id: randomUUID(), p_book_id: b.id, p_written: "x" })).error?.code).toBe("42501");
  });
});

describe("AI suggestions on a saved recall", () => {
  it("send that person's recall and its ideas, save nothing, and send nothing for another person's recall", async () => {
    const b = book(A, 3);
    const id = randomUUID();
    await save(dbA, b.id, id, "what I wrote about it");
    sent.length = 0;
    expect(await suggest.suggestMarks(dbB, B, b.id, id)).toEqual({ status: "blocked", blocker: "no_recall" });
    expect(sent).toEqual([]);
    const out = await suggest.suggestMarks(dbA, A, b.id, id);
    expect(out).toEqual({ status: "suggested", suggestions: { [b.lessons[0]!.id]: "remembered", [b.lessons[1]!.id]: "missed" }, asked: 3 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.user).toBe(A);
    expect(sent[0]!.text).toContain("what I wrote about it");
    for (const l of b.lessons) expect(sent[0]!.text).toContain(l.title);
    expect(psql(`select count(*) from public.book_recall_ideas where recall_id = '${id}' and mark is not null`)).toBe("0");
  });
});

describe("deletion, and the file itself", () => {
  it("applying the file again keeps the rows and the rules", () => {
    const rules = () =>
      psql(`select string_agg(x, ',' order by x) from (
        select tablename || '.' || policyname || ':' || permissive || ':' || cmd as x from pg_policies where tablename in ('book_recalls','book_recall_ideas')
        union all select table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants where table_name in ('book_recalls','book_recall_ideas') and grantee in ('anon','authenticated')
        union all select table_name || '.' || column_name || ':' || grantee || ':' || privilege_type from information_schema.column_privileges where table_name in ('book_recalls','book_recall_ideas') and grantee = 'authenticated' and privilege_type = 'UPDATE'
        union all select proname || ':' || prosecdef::text || ':' || has_function_privilege('anon', oid, 'execute')::text from pg_proc where proname = 'save_recall') t`);
    const before = [total(A), rules()];
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(FILE), stdio: ["pipe", "pipe", "pipe"] });
    expect([total(A), rules()]).toEqual(before);
    const both = (t: string, own: string) => `${t}.${t}_no_connector:RESTRICTIVE:ALL,${t}.${t}_own_row:PERMISSIVE:ALL,${t}.${own}:authenticated:UPDATE,${t}:authenticated:DELETE,${t}:authenticated:INSERT,${t}:authenticated:SELECT`;
    expect(before[1]!.split(",").sort()).toEqual([...both("book_recall_ideas", "mark").split(","), ...both("book_recalls", "written").split(","), "save_recall:false:false"].sort());
  });

  it("an idea row goes with its lesson, a recall with its book (not with the bin), everything with the account and only that account", async () => {
    const mine = book(A, 3);
    const theirs = book(B, 2);
    const [id, theirId] = [randomUUID(), randomUUID()];
    await save(dbA, mine.id, id);
    await save(dbB, theirs.id, theirId);
    psql(`delete from public.lessons where id = '${mine.lessons[0]!.id}'`);
    expect(held(A, id)).toBe("from memory|2");
    psql(`update public.books set deleted_at = now() where id = '${mine.id}'`);
    expect(held(A, id)).toBe("from memory|2");
    psql(`delete from public.books where id = '${mine.id}'`);
    expect(held(A, id)).toBe("-|0");
    expect(total(A)).not.toBe("0:0");
    const bs = total(B);
    psql(`select public.purge_user_data('${A}'::uuid)`);
    expect(total(A)).toBe("0:0");
    expect(total(B)).toBe(bs);
    expect(held(B, theirId)).toBe("from memory|2");
  });
});
