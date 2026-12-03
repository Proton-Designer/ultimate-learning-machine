/**
 * Prerequisite order and "do the books agree?" (card F20, database file 20261203001000) on a local throwaway database, as TWO different people, a connector
 * session and a signed-out visitor (scripts/test-promotions.sh).
 *
 * REAL: the database (claim, save and release, row rules, column rights, foreign keys), PostgREST and the app's own reading, asking and writing code, each
 * called with that caller's own database client. Faked: only the AI call.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const sent: string[] = [];
let answer: (text: string) => unknown;
vi.mock("@/lib/ai/gateway", () => ({
  gatewayChat: async (_c: unknown, _u: string, _f: string, messages: { content: string }[]) => (sent.push(messages[1]!.content), answer(messages[1]!.content)),
}));

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-2020-0000-0000-00000000000a";
const B = "bbbbbbbb-2020-0000-0000-00000000000b";
const FILE = "supabase/migrations/20261203001000_prerequisites_and_comparisons.sql";
const TABLES = ["book_prerequisites", "lesson_prerequisites", "concept_comparisons", "comparison_reasons"] as const;

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
const claimsOf = (user: string) => `set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true)`;
const psqlAs = (user: string, sql: string) => psql(`begin; ${claimsOf(user)}; ${sql}; commit;`);
const client = (claims: Record<string, unknown>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;

let server: SupabaseClient<Database>;
let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let app: SupabaseClient<Database>;
let anon: SupabaseClient<Database>;
let store: typeof import("@/lib/self-mastery/foundations/store");
let finding: typeof import("@/lib/self-mastery/foundations/find");
let compareStore: typeof import("@/lib/self-mastery/compare/store");
let comparing: typeof import("@/lib/self-mastery/compare/compare");
let rules: typeof import("@/lib/self-mastery/compare/rules");
let feed: typeof import("@/lib/self-mastery/feed/build-feed");

let place = 0;
function lesson(user: string, book: string, status: "active" | "archived" = "active"): string {
  const [section, chunk, id] = [randomUUID(), randomUUID(), randomUUID()];
  const rank = ++place;
  psqlAs(user, `insert into public.book_sections (id, book_id, title) values ('${section}', '${book}', 'S');
    insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${book}', '${section}', 't');
    insert into public.lessons (id, book_id, section_id, source_chunk_id, title, core_claim, mechanism, provenance_quote) values ('${id}', '${book}', '${section}', '${chunk}', 'Idea ${rank}', 'Claim', 'Why', 'q')`);
  psql(`update public.lessons set status = '${status}', rank = ${rank} where id = '${id}'`);
  return id;
}
function book(user: string, ideas = 0) {
  const id = randomUUID();
  psqlAs(user, `insert into public.books (id, title, status) values ('${id}', 'Book ${++place}', 'ready')`);
  return { id, lessons: Array.from({ length: ideas }, () => lesson(user, id)) };
}
/** Every idea builds on the one before it; the first on the last (a circle). */
const chain = (text: string) => {
  const n = (JSON.parse(text.split("\n")[1]!) as unknown[]).length;
  return { ok: true, attempts: 1, content: JSON.stringify({ ideas: Array.from({ length: n }, (_, i) => ({ n: i + 1, builds_on: [i === 0 ? n : i] })) }) };
};
const partly = (text: string) => ({ ok: true, attempts: 1, content: JSON.stringify({ verdict: "partly", books: (JSON.parse(text.split("\n")[1]!) as { n: number }[]).map((b) => ({ n: b.n, reason: `reason ${b.n}` })) }) });
const total = (user: string) => psql(`select ${TABLES.map((t) => `(select count(*) from public.${t} where user_id = '${user}')`).join(" || ':' || ")}`);

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@foundations.test'), ('${B}', 'b@foundations.test')`);
  for (const u of [A, B]) psql(`insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  // exactly as lib/mcp/session.ts marks a connector session
  app = client({ sub: A, role: "authenticated", ulm_connector: true });
  anon = client({ role: "anon" });
  server = client({ role: "service_role" });
  store = await import("@/lib/self-mastery/foundations/store");
  finding = await import("@/lib/self-mastery/foundations/find");
  compareStore = await import("@/lib/self-mastery/compare/store");
  comparing = await import("@/lib/self-mastery/compare/compare");
  rules = await import("@/lib/self-mastery/compare/rules");
  feed = await import("@/lib/self-mastery/feed/build-feed");
});
beforeEach(() => {
  sent.length = 0;
  answer = chain;
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("what builds on what", () => {
  it("sends the active ideas once, saves the links without the circle, and the feed gives foundations first", async () => {
    const b = book(A, 3);
    lesson(A, b.id, "archived");
    await expect(finding.findFoundations(dbA, A, b.id)).resolves.toEqual({ status: "saved", links: 2, dropped: 1 });
    expect(sent).toHaveLength(1);
    const saved = await store.loadBookFoundations(dbA, A, b.id);
    if (!saved.available) throw new Error("unavailable");
    const [one, two, three] = b.lessons as [string, string, string];
    expect([saved.dropped, saved.sent.size, [...saved.needs].sort()]).toEqual([1, 3, [[one, [three]], [two, [one]]].sort()]);
    const shown = await feed.fetchFeedLessons(dbA, A, undefined, await store.loadAllNeeds(dbA, A));
    expect(shown.map((l) => l.id).filter((id) => b.lessons.includes(id))).toEqual([three, one, two]);
  });

  it("one request at a time; an abandoned claim runs out; the database refuses what is not of this book", async () => {
    const b = book(A, 2);
    const other = book(A, 1);
    const [old, fresh] = [randomUUID(), randomUUID()];
    await expect(store.claimFoundations(dbA, b.id, old)).resolves.toBe("claimed");
    await expect(finding.findFoundations(dbA, A, b.id)).resolves.toEqual({ status: "failed", message: finding.WORDS.busy });
    expect(sent).toHaveLength(0);
    psql(`update public.book_prerequisites set claimed_at = now() - interval '121 seconds' where book_id = '${b.id}'`);
    await expect(store.claimFoundations(dbA, b.id, fresh)).resolves.toBe("claimed");
    await expect(store.saveFoundations(dbA, b.id, old, b.lessons, [], 0)).resolves.toBe("lost");
    await expect(store.saveFoundations(dbA, b.id, fresh, [...b.lessons, ...other.lessons], [], 0)).resolves.toBe("changed");
    await expect(store.saveFoundations(dbA, b.id, fresh, b.lessons, [{ lesson_id: b.lessons[0]!, needs_id: other.lessons[0]! }], 0)).rejects.toMatchObject({ message: expect.stringContaining("outside") });
    await expect(store.saveFoundations(dbA, b.id, fresh, b.lessons, [{ lesson_id: b.lessons[0]!, needs_id: b.lessons[0]! }], 0)).rejects.toMatchObject({ code: "23514" });
    await expect(store.saveFoundations(dbA, b.id, fresh, b.lessons, [], 0)).resolves.toBe("saved");
    psql(`update public.books set deleted_at = now() where id = '${other.id}'`);
    await expect(store.claimFoundations(dbA, other.id, randomUUID())).resolves.toBe("no_book");
  });
});

describe("do the books agree", () => {
  it("saves a reason for every lesson of an idea in two books; a one-book idea or a changed one is refused", async () => {
    const [x, y] = [book(A, 1), book(A, 2)];
    const ids = [...x.lessons, y.lessons[0]!];
    answer = partly;
    await expect(comparing.compareBooks(dbA, A, ids)).resolves.toEqual({ status: "saved" });
    const saved = await compareStore.loadComparisons(dbA, A);
    if (!saved.available) throw new Error("unavailable");
    const mine = saved.byAnchor.get([...ids].sort()[0]!)!;
    expect([mine.stance, mine.reasons.size]).toEqual(["partly", 2]);
    await expect(comparing.compareBooks(dbA, A, y.lessons)).resolves.toEqual({ status: "failed", message: comparing.WORDS.no_idea });
    const anchor = [...ids].sort()[0]!;
    const claim = randomUUID();
    await expect(compareStore.claimComparison(dbA, anchor, claim)).resolves.toBe("claimed");
    await expect(compareStore.claimComparison(dbA, anchor, randomUUID())).resolves.toBe("busy");
    const rows = (list: string[]) => list.map((lesson_id) => ({ lesson_id, reason: "r" }));
    const lone = [anchor, ...(y.lessons.includes(anchor) ? y.lessons.filter((l) => l !== anchor) : [])];
    await expect(compareStore.saveComparison(dbA, anchor, claim, "agree", rows(lone))).resolves.toBe("changed");
    await expect(compareStore.saveComparison(dbA, anchor, claim, "agree", rows(ids.filter((i) => i !== anchor).concat(y.lessons[1]!)))).resolves.toBe("changed");
    await expect(compareStore.saveComparison(dbA, anchor, claim, "maybe" as never, rows(ids))).rejects.toMatchObject({ code: "23514" });
    await expect(compareStore.saveComparison(dbA, anchor, randomUUID(), "agree", rows(ids))).resolves.toBe("lost");
    await compareStore.releaseComparison(dbA, anchor, claim);
    // a refused or dropped try keeps the earlier answer
    const after = await compareStore.loadComparisons(dbA, A);
    expect(after.available && after.byAnchor.get(anchor)!.stance).toBe("partly");
  });
});

describe("a compared book that is deleted afterwards", () => {
  it("takes the whole answer off the screen: what was said about three books is not said about the two left", async () => {
    const three = [book(A, 1), book(A, 1), book(A, 1)];
    const ids = three.map((b) => b.lessons[0]!);
    const anchor = [...ids].sort()[0]!;
    answer = partly;
    await expect(comparing.compareBooks(dbA, A, ids)).resolves.toEqual({ status: "saved" });
    const shown = async (lessons: string[]) => {
      const saved = await compareStore.loadComparisons(dbA, A);
      if (!saved.available) throw new Error("unavailable");
      return rules.comparisonOf(lessons, saved.byAnchor)?.stance ?? null;
    };
    expect(await shown(ids)).toBe("partly");
    // not the book the answer is filed under: that one takes the whole answer with it
    const gone = three.find((b) => b.lessons[0] !== anchor)!;
    psql(`delete from public.books where id = '${gone.id}'`);
    expect(psql(`select lesson_count || ':' || (select count(*) from public.comparison_reasons r where r.anchor_id = c.anchor_id) from public.concept_comparisons c where anchor_id = '${anchor}'`)).toBe("3:2");
    expect(await shown(ids.filter((i) => i !== gone.lessons[0]))).toBeNull();
    // asked again about the two, it is shown again
    const two = ids.filter((i) => i !== gone.lessons[0]);
    await expect(comparing.compareBooks(dbA, A, two)).resolves.toEqual({ status: "saved" });
    expect(await shown(two)).toBe("partly");
  });
});

describe("two people, a connected app, a signed-out visitor", () => {
  it("each sees and changes only their own", async () => {
    const [x, y] = [book(A, 2), book(A, 1)];
    await finding.findFoundations(dbA, A, x.id);
    answer = partly;
    await comparing.compareBooks(dbA, A, [x.lessons[0]!, y.lessons[0]!]);
    const before = total(A);
    for (const [who, db] of [["B", dbB], ["connector", app]] as const) {
      for (const table of TABLES) {
        const read = await db.from(table).select("user_id").eq("user_id", A);
        expect([read.error, read.data], `${who} ${table}`).toEqual([null, []]);
        await db.from(table).delete().eq("user_id", A);
      }
      await db.rpc("release_prerequisites", { p_book_id: x.id, p_claim: randomUUID() });
    }
    expect((await dbB.rpc("claim_prerequisites", { p_book_id: x.id, p_claim: randomUUID() })).error?.message).toContain("not available");
    expect((await dbB.rpc("claim_comparison", { p_anchor: x.lessons[0]!, p_claim: randomUUID() })).error?.message).toContain("not available");
    expect((await app.rpc("claim_prerequisites", { p_book_id: x.id, p_claim: randomUUID() })).error?.code).toBe("42501");
    expect((await app.rpc("claim_comparison", { p_anchor: x.lessons[0]!, p_claim: randomUUID() })).error?.code).toBe("42501");
    for (const table of TABLES) expect((await anon.from(table).select("user_id")).error?.code, table).toBe("42501");
    expect((await anon.rpc("claim_prerequisites", { p_book_id: x.id, p_claim: randomUUID() })).error?.code).toBe("42501");
    expect((await anon.rpc("claim_comparison", { p_anchor: x.lessons[0]!, p_claim: randomUUID() })).error?.code).toBe("42501");
    expect(total(A)).toBe(before);
    // even the server key cannot tie one person's rows to another's book or idea
    expect((await server.from("book_prerequisites").insert({ user_id: B, book_id: x.id })).error?.code).toBe("23503");
    expect((await server.from("concept_comparisons").insert({ user_id: B, anchor_id: x.lessons[0]! })).error?.code).toBe("23503");
  });
});

// the row rules hide another person's and a binned book from the caller; the functions and the app's own reads hold the rules themselves, shown where no row
// rule applies
describe("behind the row rules", () => {
  const withoutRowRules = (call: string) => () => psql(`begin; select set_config('request.jwt.claims', '{"sub":"${A}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${A}', true); select ${call}; rollback;`);
  it("the functions refuse a binned, unfinished or foreign book and idea", () => {
    const [binned, unfinished, theirs, fine] = [book(A, 1), book(A, 1), book(B, 1), book(A, 1)];
    psql(`update public.books set deleted_at = now() where id = '${binned.id}'; update public.books set status = 'processing' where id = '${unfinished.id}'`);
    for (const wrong of [binned, unfinished, theirs]) {
      expect(withoutRowRules(`public.claim_prerequisites('${wrong.id}', '${randomUUID()}')`)).toThrow(/claim_prerequisites: book not available/);
      expect(withoutRowRules(`public.save_prerequisites('${wrong.id}', '${randomUUID()}', array[]::uuid[], '[]'::jsonb, 0)`)).toThrow(/save_prerequisites: book not available/);
      expect(withoutRowRules(`public.claim_comparison('${wrong.lessons[0]}', '${randomUUID()}')`)).toThrow(/claim_comparison: idea not available/);
    }
    expect(withoutRowRules(`public.claim_prerequisites('${fine.id}', '${randomUUID()}')`)()).toContain("claimed");
    expect(withoutRowRules(`public.claim_comparison('${fine.lessons[0]}', '${randomUUID()}')`)()).toContain("claimed");
  });

  it("a comparison with a lesson of a binned book, or of another person, is not saved even where no row rule applies", () => {
    const [mine, second, binned, theirs] = [book(A, 1), book(A, 1), book(A, 1), book(B, 1)];
    psql(`update public.books set deleted_at = now() where id = '${binned.id}'`);
    const anchor = mine.lessons[0]!;
    const claim = randomUUID();
    const saving = (other: string) =>
      withoutRowRules(`public.claim_comparison('${anchor}', '${claim}'), public.save_comparison('${anchor}', '${claim}', 'agree', '[{"lesson_id":"${anchor}","reason":"r"},{"lesson_id":"${other}","reason":"r"}]'::jsonb)`);
    expect(saving(binned.lessons[0]!)()).toContain("changed");
    expect(saving(theirs.lessons[0]!)()).toContain("changed");
    expect(saving(second.lessons[0]!)()).toContain("saved");
  });

  it("the server key passes every row rule: the app's reads still ask for the named person's own", async () => {
    const [x, y] = [book(A, 2), book(A, 1)];
    await expect(finding.findFoundations(server, B, x.id)).resolves.toEqual({ status: "failed", message: finding.WORDS.no_book });
    await expect(comparing.compareBooks(server, B, [x.lessons[0]!, y.lessons[0]!])).resolves.toEqual({ status: "failed", message: comparing.WORDS.no_idea });
    expect(sent).toHaveLength(0);
  });
});

describe("deletion, and the file itself", () => {
  it("links go with their lessons and book, a comparison with its lessons, everything with the account only", async () => {
    const [x, y, theirs] = [book(A, 3), book(A, 1), book(B, 2)];
    await finding.findFoundations(dbA, A, x.id);
    await finding.findFoundations(dbB, B, theirs.id);
    answer = partly;
    const ids = [x.lessons[0]!, y.lessons[0]!];
    await comparing.compareBooks(dbA, A, ids);
    const anchor = [...ids].sort()[0]!;
    const rules = () =>
      psql(`select string_agg(x, ',' order by x) from (
        select tablename || '.' || policyname || ':' || permissive || ':' || cmd as x from pg_policies where tablename in (${TABLES.map((t) => `'${t}'`).join(",")})
        union all select table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants where table_name in (${TABLES.map((t) => `'${t}'`).join(",")}) and grantee in ('anon','authenticated')
        union all select proname || ':' || prosecdef::text || ':' || has_function_privilege('anon', oid, 'execute')::text from pg_proc where proname ~ '^(claim|save|release)_(prerequisites|comparison)$') t`);
    const before = [total(A), rules()];
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(FILE), stdio: ["pipe", "pipe", "pipe"] });
    expect([total(A), rules()]).toEqual(before);
    expect(before[1]).not.toContain(":true");
    const links = () => psql(`select count(*) from public.lesson_prerequisites where book_id = '${x.id}'`);
    expect(links()).toBe("2");
    psql(`delete from public.lessons where id = '${x.lessons[1]}'`);
    expect(links()).toBe("1");
    const reasons = () => psql(`select count(*) from public.comparison_reasons where anchor_id = '${anchor}'`);
    expect(reasons()).toBe("2");
    psql(`delete from public.books where id = '${anchor === x.lessons[0] ? y.id : x.id}'`);
    expect(reasons()).toBe("1");
    psql(`delete from public.books where user_id = '${A}'`);
    expect(total(A)).toBe("0:0:0:0");
    const bs = total(B);
    expect(bs).not.toBe("0:0:0:0");
    psql(`select public.purge_user_data('${A}'::uuid)`);
    expect(total(B)).toBe(bs);
  });
});
