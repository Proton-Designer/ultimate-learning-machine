/**
 * Importance ranking (card F16, database file 20261203000700) on a local throwaway database, as TWO different people, a connector session and a signed-out
 * visitor (scripts/test-promotions.sh).
 *
 * REAL: the database (claim, save and release, row rules, column rights, foreign keys, limits), PostgREST and the app's own reading, ranking and writing code,
 * each called with that caller's own database client. Faked: only the AI call.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const sent: { user: string; text: string }[] = [];
let answer: (text: string) => Promise<unknown>;
vi.mock("@/lib/ai/gateway", () => ({
  gatewayChat: async (_c: unknown, user: string, _f: string, messages: { content: string }[]) => {
    sent.push({ user, text: messages[1]!.content });
    return answer(messages[1]!.content);
  },
}));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-1616-0000-0000-00000000000a";
const B = "bbbbbbbb-1616-0000-0000-00000000000b";
const FILE = "supabase/migrations/20261203000700_book_rankings.sql";

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
const claimsOf = (user: string) => `set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true)`;
const psqlAs = (user: string, sql: string) => psql(`begin; ${claimsOf(user)}; ${sql}; commit;`);
/** Runs one statement as this person and keeps its transaction OPEN for a few seconds, so that a second caller really arrives while the first is at work. */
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
const client = (claims: Record<string, unknown>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;

let server: SupabaseClient<Database>;
let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let app: SupabaseClient<Database>;
let anon: SupabaseClient<Database>;
let store: typeof import("@/lib/self-mastery/ranking/store");
let ranking: typeof import("@/lib/self-mastery/ranking/rank");
let concepts: typeof import("@/lib/self-mastery/concepts/fetch-concepts");
let feed: typeof import("@/lib/self-mastery/feed/build-feed");

let rank = 0;
function lesson(user: string, book: string, status: "active" | "archived" = "active"): string {
  const [section, chunk, id] = [randomUUID(), randomUUID(), randomUUID()];
  const place = ++rank;
  psqlAs(user, `insert into public.book_sections (id, book_id, title) values ('${section}', '${book}', 'S');
    insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${section}', 't');
    insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, mechanism, provenance_quote) values ('${id}', '${book}', '${section}', '${chunk}', 'Idea ${place}', 'Claim', 'Why', 'q')`);
  psql(`update public.lessons set status = '${status}', rank = ${place} where id = '${id}'`);
  return id;
}
function book(user: string, ideas = 0) {
  const id = randomUUID();
  psqlAs(user, `insert into public.books (id, title, status) values ('${id}', 'Book ${++rank}', 'ready')`);
  return { id, lessons: Array.from({ length: ideas }, () => lesson(user, id)) };
}
/** Every idea in the order sent, the groups given in turn. */
const says = (groups: string[]) => async (text: string) => {
  const n = (JSON.parse(text.split("\n")[1]!) as unknown[]).length;
  return { ok: true, attempts: 1, content: JSON.stringify({ ideas: Array.from({ length: n }, (_, i) => ({ n: i + 1, group: groups[i % groups.length], reason: `reason ${i + 1}` })) }) };
};
const total = (user: string) => psql(`select (select count(*) from public.book_rankings where user_id = '${user}') || ':' || (select count(*) from public.lesson_importance where user_id = '${user}')`);
const groupsOf = (bookId: string) => psql(`select coalesce(string_agg(tier || '/' || reason, ',' order by reason), '') from public.lesson_importance where book_id = '${bookId}'`);
const claimOf = (bookId: string) => psql(`select coalesce(claim::text, '-') from public.book_rankings where book_id = '${bookId}'`);
const rows = (ids: string[], tier: "core" | "useful" | "nice" = "useful") => ids.map((lesson_id) => ({ lesson_id, tier, reason: "r" }));

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@ranking.test'), ('${B}', 'b@ranking.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  // exactly as lib/mcp/session.ts marks a connector session
  app = client({ sub: A, role: "authenticated", ulm_connector: true });
  anon = client({ role: "anon" });
  server = client({ role: "service_role" });
  store = await import("@/lib/self-mastery/ranking/store");
  ranking = await import("@/lib/self-mastery/ranking/rank");
  concepts = await import("@/lib/self-mastery/concepts/fetch-concepts");
  feed = await import("@/lib/self-mastery/feed/build-feed");
});
beforeEach(() => {
  sent.length = 0;
  answer = says(["core", "useful", "nice"]);
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("ranking a book", () => {
  it("sends the active ideas once, saves the whole ranking, lowers core beyond a fifth, and drops the claim", async () => {
    const b = book(A, 6);
    lesson(A, b.id, "archived");
    await expect(ranking.rankBook(dbA, A, b.id)).resolves.toEqual({ status: "saved", ideas: 6, lowered: 0 });
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!.text.split("\n")[1]!)).toHaveLength(6);
    const saved = await store.loadBookRanking(dbA, A, b.id);
    if (!saved.available) throw new Error("unavailable");
    expect([saved.ideas, saved.lowered, Boolean(saved.rankedAt)]).toEqual([6, 0, true]);
    expect(b.lessons.map((l) => saved.byLesson.get(l)!.tier)).toEqual(["core", "useful", "nice", "core", "useful", "nice"]);
    expect(claimOf(b.id)).toBe("-");
    answer = says(["core"]);
    await expect(ranking.rankBook(dbA, A, b.id)).resolves.toEqual({ status: "saved", ideas: 6, lowered: 4 });
    expect(psql(`select string_agg(tier, ',' order by reason) from public.lesson_importance where book_id = '${b.id}'`)).toBe("core,core,useful,useful,useful,useful");
    expect(psql(`select count(*) from public.book_rankings where book_id = '${b.id}'`)).toBe("1");
  });

  it("an answer that is not whole saves nothing and keeps the earlier ranking; the next press may ask again", async () => {
    const b = book(A, 3);
    await ranking.rankBook(dbA, A, b.id);
    const before = groupsOf(b.id);
    answer = async () => ({ ok: true, attempts: 1, content: '{"ideas":[{"n":1,"group":"core","reason":"r"}]}' });
    await expect(ranking.rankBook(dbA, A, b.id)).resolves.toEqual({ status: "failed", message: ranking.WORDS.not_whole });
    expect(groupsOf(b.id)).toBe(before);
    expect(claimOf(b.id)).toBe("-");
    answer = says(["nice"]);
    await expect(ranking.rankBook(dbA, A, b.id)).resolves.toMatchObject({ status: "saved" });
  });

  it("two presses at once send one request and save once", async () => {
    const b = book(A, 4);
    let release!: () => void;
    const wait = new Promise<void>((r) => (release = r));
    const whole = says(["useful"]);
    answer = async (text) => (await wait, whole(text));
    const first = ranking.rankBook(dbA, A, b.id);
    const second = ranking.rankBook(dbA, A, b.id);
    const loser = await Promise.race([first, second]);
    expect(loser).toEqual({ status: "failed", message: ranking.WORDS.busy });
    release();
    expect((await Promise.all([first, second])).map((r) => r.status).sort()).toEqual(["failed", "saved"]);
    expect(sent).toHaveLength(1);
    expect(total(A)).toContain(":");
    expect(psql(`select count(*) from public.lesson_importance where book_id = '${b.id}'`)).toBe("4");
  });

  it("claims at the very same moment: one wins", async () => {
    const b = book(A, 1);
    const held = holdingAs(A, `select public.claim_ranking('${b.id}', '${randomUUID()}')`);
    await held.holding;
    await expect(store.claimRanking(dbA, b.id, randomUUID())).resolves.toBe("busy");
    await held.done;
  });

  it("an abandoned claim runs out after 2 minutes; then the earlier holder can no longer save", async () => {
    const b = book(A, 2);
    const [old, fresh] = [randomUUID(), randomUUID()];
    await expect(store.claimRanking(dbA, b.id, old)).resolves.toBe("claimed");
    psql(`update public.book_rankings set claimed_at = now() - interval '119 seconds' where book_id = '${b.id}'`);
    await expect(store.claimRanking(dbA, b.id, fresh)).resolves.toBe("busy");
    psql(`update public.book_rankings set claimed_at = now() - interval '121 seconds' where book_id = '${b.id}'`);
    await expect(store.claimRanking(dbA, b.id, fresh)).resolves.toBe("claimed");
    await expect(store.saveRanking(dbA, b.id, old, rows(b.lessons), 0)).resolves.toBe("lost");
    await store.releaseRanking(dbA, b.id, old);
    expect(claimOf(b.id)).toBe(fresh);
    expect(groupsOf(b.id)).toBe("");
    await expect(store.saveRanking(dbA, b.id, fresh, rows(b.lessons), 0)).resolves.toBe("saved");
    await expect(store.saveRanking(dbA, b.id, fresh, rows(b.lessons, "nice"), 0)).resolves.toBe("lost");
  });

  it("the database itself refuses a ranking that is not of this book's active ideas, once each, with core at most a fifth", async () => {
    const b = book(A, 6);
    const other = book(A, 1);
    const gone = lesson(A, b.id, "archived");
    const claim = randomUUID();
    await store.claimRanking(dbA, b.id, claim);
    const six = rows(b.lessons);
    for (const wrong of [[...six.slice(0, 5), ...rows(other.lessons)], [...six.slice(0, 5), ...rows([gone])], [...six, six[0]!], [...six.slice(0, 5), ...rows([randomUUID()])]]) {
      await expect(store.saveRanking(dbA, b.id, claim, wrong, 0)).resolves.toBe("changed");
    }
    await expect(store.saveRanking(dbA, b.id, claim, six.map((r, i) => ({ ...r, tier: i < 3 ? ("core" as const) : r.tier })), 0)).rejects.toMatchObject({ message: expect.stringContaining("too many core") });
    await expect(store.saveRanking(dbA, b.id, claim, [], 0)).rejects.toMatchObject({ message: expect.stringContaining("nothing to save") });
    await expect(store.saveRanking(dbA, b.id, claim, [{ ...six[0]!, tier: "vital" as never }], 0)).rejects.toMatchObject({ code: "23514" });
    await expect(store.saveRanking(dbA, b.id, claim, [{ ...six[0]!, reason: "  " }], 0)).rejects.toMatchObject({ code: "23514" });
    await expect(store.saveRanking(dbA, b.id, claim, [{ ...six[0]!, reason: "r".repeat(201) }], 0)).rejects.toMatchObject({ code: "23514" });
    expect(groupsOf(b.id)).toBe("");
    await expect(store.saveRanking(dbA, b.id, claim, six.map((r, i) => ({ ...r, tier: i < 2 ? ("core" as const) : r.tier })), 0)).resolves.toBe("saved");
  });

  it("nothing for a binned or unfinished book", async () => {
    const binned = book(A, 1);
    psql(`update public.books set deleted_at = now() where id = '${binned.id}'`);
    const unfinished = book(A, 1);
    psql(`update public.books set status = 'processing' where id = '${unfinished.id}'`);
    for (const b of [binned, unfinished]) {
      await expect(store.claimRanking(dbA, b.id, randomUUID())).resolves.toBe("no_book");
      await expect(store.saveRanking(dbA, b.id, randomUUID(), rows(b.lessons), 0)).resolves.toBe("no_book");
      expect(psql(`select count(*) from public.book_rankings where book_id = '${b.id}'`)).toBe("0");
    }
  });

  // the row rules hide another person's and a binned book from the caller; the functions and the app's own read hold the rule themselves, shown where no row rule applies
  it("holds the book rules itself, not only through the row rules", async () => {
    const binned = book(A, 1);
    psql(`update public.books set deleted_at = now() where id = '${binned.id}'`);
    const unfinished = book(A, 1);
    psql(`update public.books set status = 'processing' where id = '${unfinished.id}'`);
    const theirs = book(B, 1);
    const fine = book(A, 1);
    const withoutRowRules = (call: string) => () => psql(`begin; select set_config('request.jwt.claims', '{"sub":"${A}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${A}', true); select ${call}; rollback;`);
    const claim = (id: string) => withoutRowRules(`public.claim_ranking('${id}', '${randomUUID()}')`);
    const save = (id: string) => withoutRowRules(`public.save_ranking('${id}', '${randomUUID()}', '[]'::jsonb, 0)`);
    for (const wrong of [binned, unfinished, theirs]) {
      expect(claim(wrong.id)).toThrow(/claim_ranking: book not available/);
      expect(save(wrong.id)).toThrow(/save_ranking: book not available/);
    }
    expect(claim(fine.id)()).toContain("claimed");
    expect(save(fine.id)()).toContain("lost");
    // the server key passes every row rule: the app's read still asks for the named person's own book
    await expect(ranking.rankBook(server, B, fine.id)).resolves.toEqual({ status: "failed", message: ranking.WORDS.no_book });
    expect(sent).toHaveLength(0);
  });

  it("changes no lesson, card or review date", async () => {
    const b = book(A, 3);
    // whole rows, so no column of a lesson, a card, its review state or a review can have moved
    const snapshot = () => psql(`select (select string_agg(l::text, ',' order by l.id) from public.lessons l where l.book_id = '${b.id}') || ' | ' ||
      coalesce((select string_agg(c::text, ',' order by c.id) from public.cards c where c.book_id = '${b.id}'), '') || ' | ' ||
      coalesce((select string_agg(s::text, ',' order by s.card_id) from public.card_states s where s.book_id = '${b.id}'), '') || ' | ' ||
      (select count(*) from public.reviews r where r.book_id = '${b.id}')`);
    psqlAs(A, `insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values (gen_random_uuid(), '${b.lessons[0]}', '${b.id}', 'free_recall', 'Q?', 'A.');
      insert into public.card_states (card_id, book_id, state) select id, book_id, 'new' from public.cards where book_id = '${b.id}'`);
    const before = snapshot();
    await ranking.rankBook(dbA, A, b.id);
    expect(snapshot()).toBe(before);
  });
});

describe("where it is used", () => {
  it("the concept map and the feed put this person's core ideas first, whatever their place on the list", async () => {
    psql(`delete from public.books where user_id = '${A}'`);
    const b = book(A, 10);
    const claim = randomUUID();
    await store.claimRanking(dbA, b.id, claim);
    await store.saveRanking(dbA, b.id, claim, b.lessons.map((lesson_id, i) => ({ lesson_id, tier: i === 9 ? ("core" as const) : i === 0 ? ("nice" as const) : ("useful" as const), reason: "r" })), 0);
    const map = await concepts.fetchConceptMap(dbA, A);
    expect(map.concepts[0]!.id).toBe(b.lessons[9]);
    expect(map.concepts.filter((c) => c.core).map((c) => c.id)).toEqual([b.lessons[9]]);
    const shown = await feed.fetchFeedLessons(dbA, A, await store.loadAllRankings(dbA, A));
    expect(shown[0]!.id).toBe(b.lessons[9]);
    expect(shown.at(-1)!.id).toBe(b.lessons[0]);
    // the other person's reads hold nothing of this ranking
    expect(await store.loadAllRankings(dbB, B)).toEqual({ books: new Set(), tiers: new Map() });
    expect(await store.loadAllRankings(dbB, A)).toEqual({ books: new Set(), tiers: new Map() });
  });
});

describe("two people", () => {
  it("see, change, claim and delete nothing of each other", async () => {
    const mine = book(A, 2);
    await ranking.rankBook(dbA, A, mine.id);
    const before = [total(A), groupsOf(mine.id)];
    expect(await store.loadBookRanking(dbB, A, mine.id)).toMatchObject({ rankedAt: null });
    for (const table of ["book_rankings", "lesson_importance"] as const) {
      const read = await dbB.from(table).select("user_id").eq("user_id", A);
      expect([read.error, read.data]).toEqual([null, []]);
    }
    await expect(store.claimRanking(dbB, mine.id, randomUUID())).resolves.toBe("no_book");
    await expect(ranking.rankBook(dbB, B, mine.id)).resolves.toEqual({ status: "failed", message: ranking.WORDS.no_book });
    await dbB.from("lesson_importance").delete().eq("book_id", mine.id);
    await dbB.from("book_rankings").update({ lowered: 9 }).eq("book_id", mine.id);
    await dbB.from("book_rankings").delete().eq("book_id", mine.id);
    await store.releaseRanking(dbB, mine.id, randomUUID());
    expect([total(A), groupsOf(mine.id)]).toEqual(before);
    expect((await dbB.from("book_rankings").insert({ user_id: A, book_id: book(A, 1).id })).error?.code).toBe("42501");
    expect((await dbB.from("book_rankings").insert({ user_id: B, book_id: mine.id })).error?.code).toBe("23503");
    expect((await dbB.from("lesson_importance").insert({ user_id: A, book_id: mine.id, lesson_id: lesson(A, mine.id), tier: "core", reason: "r" })).error?.code).toBe("42501");
  });

  it("even the server key cannot mix them", async () => {
    const mine = book(A, 1);
    const theirs = book(B, 1);
    expect((await server.from("book_rankings").insert({ user_id: A, book_id: theirs.id })).error?.code).toBe("23503");
    await server.from("book_rankings").insert({ user_id: A, book_id: mine.id });
    expect((await server.from("lesson_importance").insert({ user_id: A, book_id: mine.id, lesson_id: theirs.lessons[0]!, tier: "core", reason: "r" })).error?.code).toBe("23503");
    expect((await server.from("lesson_importance").insert({ user_id: A, book_id: theirs.id, lesson_id: mine.lessons[0]!, tier: "core", reason: "r" })).error?.code).toBe("23503");
  });

  it("only the counts, the date and the claim of a ranking can be changed, and no idea row", async () => {
    const b = book(A, 2);
    await ranking.rankBook(dbA, A, b.id);
    expect((await dbA.from("book_rankings").update({ book_id: book(A, 1).id }).eq("book_id", b.id)).error?.code).toBe("42501");
    expect((await dbA.from("lesson_importance").update({ tier: "core" }).eq("book_id", b.id)).error?.code).toBe("42501");
  });

  it("a connected app can neither read nor change; a signed-out visitor has no rights", async () => {
    const b = book(A, 2);
    await ranking.rankBook(dbA, A, b.id);
    const before = [total(A), groupsOf(b.id)];
    for (const table of ["book_rankings", "lesson_importance"] as const) {
      const read = await app.from(table).select("user_id");
      expect([read.error, read.data], table).toEqual([null, []]);
      expect((await anon.from(table).select("user_id")).error?.code, table).toBe("42501");
      expect((await anon.from(table).delete().eq("user_id", A)).error?.code, table).toBe("42501");
    }
    const c = book(A, 1);
    for (const id of [b.id, c.id]) expect((await app.rpc("claim_ranking", { p_book_id: id, p_claim: randomUUID() })).error?.code).toBe("42501");
    expect((await app.from("book_rankings").insert({ user_id: A, book_id: c.id })).error?.code).toBe("42501");
    expect((await app.from("lesson_importance").insert({ user_id: A, book_id: b.id, lesson_id: lesson(A, b.id), tier: "core", reason: "r" })).error?.code).toBe("42501");
    await app.from("lesson_importance").delete().eq("book_id", b.id);
    await app.from("book_rankings").delete().eq("book_id", b.id);
    await app.from("book_rankings").update({ lowered: 5 }).eq("book_id", b.id);
    await app.rpc("release_ranking", { p_book_id: b.id, p_claim: randomUUID() });
    expect([total(A), groupsOf(b.id)]).toEqual(before);
    for (const call of [anon.rpc("claim_ranking", { p_book_id: b.id, p_claim: randomUUID() }), anon.rpc("save_ranking", { p_book_id: b.id, p_claim: randomUUID(), p_rows: [], p_lowered: 0 }), anon.rpc("release_ranking", { p_book_id: b.id, p_claim: randomUUID() })]) {
      expect((await call).error?.code).toBe("42501");
    }
  });
});

describe("deletion, and the file itself", () => {
  it("applying the file again keeps the rows and the rules", async () => {
    const b = book(A, 2);
    await ranking.rankBook(dbA, A, b.id);
    const rules = () =>
      psql(`select string_agg(x, ',' order by x) from (
        select tablename || '.' || policyname || ':' || permissive || ':' || cmd as x from pg_policies where tablename in ('book_rankings','lesson_importance')
        union all select table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants where table_name in ('book_rankings','lesson_importance') and grantee in ('anon','authenticated')
        union all select table_name || '.' || column_name || ':' || privilege_type from information_schema.column_privileges where table_name in ('book_rankings','lesson_importance') and grantee = 'authenticated' and privilege_type = 'UPDATE'
        union all select proname || ':' || prosecdef::text || ':' || has_function_privilege('anon', oid, 'execute')::text from pg_proc where proname in ('claim_ranking','save_ranking','release_ranking')) t`);
    const before = [total(A), rules()];
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(FILE), stdio: ["pipe", "pipe", "pipe"] });
    expect([total(A), rules()]).toEqual(before);
    const table = (t: string) => [`${t}.${t}_no_connector:RESTRICTIVE:ALL`, `${t}.${t}_own_row:PERMISSIVE:ALL`, `${t}:authenticated:DELETE`, `${t}:authenticated:INSERT`, `${t}:authenticated:SELECT`];
    const updates = ["claim", "claimed_at", "ideas", "lowered", "ranked_at"].map((c) => `book_rankings.${c}:UPDATE`);
    expect(before[1]!.split(",").sort()).toEqual([...table("book_rankings"), ...table("lesson_importance"), ...updates, "claim_ranking:false:false", "release_ranking:false:false", "save_ranking:false:false"].sort());
  });

  it("a group goes with its lesson, a ranking with its book (not with the bin), everything with the account and only that account", async () => {
    const mine = book(A, 3);
    const theirs = book(B, 2);
    await ranking.rankBook(dbA, A, mine.id);
    await ranking.rankBook(dbB, B, theirs.id);
    psql(`delete from public.lessons where id = '${mine.lessons[0]}'`);
    expect(psql(`select count(*) from public.lesson_importance where book_id = '${mine.id}'`)).toBe("2");
    psql(`update public.books set deleted_at = now() where id = '${mine.id}'`);
    expect(psql(`select count(*) from public.lesson_importance where book_id = '${mine.id}'`)).toBe("2");
    psql(`delete from public.books where id = '${mine.id}'`);
    expect(psql(`select (select count(*) from public.book_rankings where book_id = '${mine.id}') + (select count(*) from public.lesson_importance where book_id = '${mine.id}')`)).toBe("0");
    const bs = total(B);
    expect(total(A)).not.toBe("0:0");
    psql(`select public.purge_user_data('${A}'::uuid)`);
    expect(total(A)).toBe("0:0");
    expect(total(B)).toBe(bs);
  });
});
