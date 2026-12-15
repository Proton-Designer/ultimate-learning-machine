/**
 * Shared library (card F24 part 2, database file 20261203001200) on a local throwaway database, as FIVE people, a connector session and a signed-out visitor.
 * REAL: the database and the app's own reading code, each called with that caller's own database client.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { signJwt } from "../integration/fake-services";
import { loadShared } from "@/lib/groups/load";
import { failureOf, listGroups } from "@/lib/groups/store";
import type { Database } from "@/lib/supabase/database.types";

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const FILE = "supabase/migrations/20261203001200_shared_library.sql";
const who = (n: string) => `${n.repeat(8)}-8888-0000-0000-00000000000${n}`;
const [A, B, C, OUT] = [who("a"), who("b"), who("c"), who("d")];
const PEOPLE = [A, B, C, OUT];
type Db = SupabaseClient<Database>;

function psql(sql: string): string {
  return execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
}
/** Runs `sql` in a transaction that stays open a while after it; resolves once the change is made (not yet committed), and `done` when it is. */
async function slowly(sql: string): Promise<{ done: Promise<void> }> {
  const p = spawn("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1"], { stdio: ["pipe", "pipe", "inherit"] });
  const done = new Promise<void>((ok, no) => p.on("close", (code) => (code === 0 ? ok() : no(new Error(`psql ${code}`)))));
  const made = new Promise<void>((ok) => p.stdout.on("data", (d: Buffer) => d.toString().includes("MADE") && ok()));
  p.stdin.end(`begin; ${sql}; \\echo MADE\nselect pg_sleep(1.5); commit;\n`);
  await Promise.race([made, done]);
  return { done };
}
const client = (claims: Record<string, unknown>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims as Record<string, string>)}` } }) as unknown as Db;
const as = (id: string) => client({ sub: id, role: "authenticated" });

let a: Db, b: Db, c: Db, out: Db, connectorA: Db, anon: Db, server: Db;

function book(user: string, title = "Book", ideas = 2): string {
  const id = randomUUID();
  // written as that person: the database takes the owner of a row from the session
  psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true);
    insert into public.books (id, title, status) values ('${id}', '${title}', 'ready');
    insert into public.lessons (book_id, title, core_claim, provenance_quote, rank) select '${id}', 'Idea ' || n, 'Claim ' || n, 'secret quote', n from generate_series(1, ${ideas}) n;
    commit;`);
  return id;
}
async function group(owner: Db, name = "Readers"): Promise<{ id: string; code: string }> {
  const made = await owner.rpc("make_group", { p_name: name, p_shown_name: "Owner" });
  expect(made.error).toBeNull();
  const code = await owner.rpc("group_code", { p_group: made.data! });
  return { id: made.data!, code: code.data! };
}
async function join(db: Db, code: string, name: string) {
  const r = await db.rpc("join_group", { p_code: code, p_shown_name: name });
  expect(r.error).toBeNull();
  return r.data;
}
const count = (sql: string) => Number(psql(`select count(*) from ${sql}`));
const everything = () => psql(`select 'g' || g::text from public.study_groups g union all select 'm' || m::text from public.group_members m union all select 'b' || b::text from public.group_books b order by 1`);

beforeAll(() => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  for (const u of PEOPLE) psql(`insert into auth.users (id, email) values ('${u}', '${u}@groups.test'); insert into public.profiles (user_id) values ('${u}') on conflict do nothing; insert into public.user_settings (user_id) values ('${u}') on conflict do nothing`);
  [a, b, c, out] = [as(A), as(B), as(C), as(OUT)];
  connectorA = client({ sub: A, role: "authenticated", ulm_connector: "true" });
  anon = client({ role: "anon" });
  server = client({ role: "service_role" });
});
beforeEach(() => void psql(`delete from public.study_groups; delete from public.group_join_tries; delete from public.lessons where user_id in (${PEOPLE.map((p) => `'${p}'`)}); delete from public.books where user_id in (${PEOPLE.map((p) => `'${p}'`)})`));
afterAll(() => {
  if (CONTAINER) for (const u of PEOPLE) psql(`select public.purge_user_data('${u}'::uuid)`);
});

/** What the screen's push does before docs/sql-drafts/d-groups.sql is applied: points only, where they are shown. */
const pushing = (c: Db, total: number, week: number) => async () => {
  const { error } = await c.rpc("refresh_group_points", { p_points: total, p_points_week: week });
  if (error) throw error;
  return "pushed" as const;
};

describe("groups", () => {
  it("off by default: nobody has a group and nothing is shared", async () => {
    expect(await listGroups(a, A)).toEqual({ available: true, groups: [], cut: false });
    expect(await loadShared(a, A, pushing(a, 9, 9), "UTC")).toEqual({ groups: [], codes: {}, books: [], pointsFailed: false, cut: false });
  });

  it("members see the same group, its copies and only the points that are shown", async () => {
    const g = await group(a);
    const bk = book(A, "Deep Work");
    expect(await join(b, ` ${g.code.toLowerCase().slice(0, 10)}-${g.code.slice(10)} `, "Bea")).toBe(g.id);
    expect((await a.rpc("share_group_book", { p_group: g.id, p_book: bk })).data).toBe(2);
    const seen = await listGroups(b, B);
    expect(seen).toMatchObject({ available: true, groups: [{ id: g.id, name: "Readers", isOwner: false, members: [{ name: "Owner", showPoints: false, points: null, week: null }, { name: "Bea" }], books: [{ userId: A, bookId: bk, title: "Deep Work", ideas: [{ title: "Idea 1", claim: "Claim 1" }, { title: "Idea 2", claim: "Claim 2" }] }] }] });
    expect(JSON.stringify(seen)).not.toContain("secret quote");
    expect((await b.rpc("set_group_points", { p_group: g.id, p_show: true, p_points: 30, p_points_week: 7 })).error).toBeNull();
    const board = await listGroups(a, A);
    expect(board.available && board.groups[0].members.find((m) => m.userId === B)).toMatchObject({ showPoints: true, points: 30, week: 7 });
    await b.rpc("set_group_points", { p_group: g.id, p_show: false, p_points: 30, p_points_week: 7 });
    expect(psql(`select show_points || '|' || coalesce(points::text, '-') || '|' || coalesce(points_week::text, '-') from public.group_members where user_id = '${B}'`)).toBe("false|-|-");
  });

  it("an outsider, a connector session and a signed-out visitor see nothing and can call nothing", async () => {
    const g = await group(a);
    await a.rpc("share_group_book", { p_group: g.id, p_book: book(A) });
    const mine = book(OUT);
    expect(await listGroups(out, OUT)).toEqual({ available: true, groups: [], cut: false });
    for (const t of ["study_groups", "group_members", "group_books"] as const) {
      const id = t === "study_groups" ? "id" : "group_id";
      expect((await out.from(t).select(id)).data).toEqual([]);
      expect((await connectorA.from(t).select(id)).data).toEqual([]);
      expect((await anon.from(t).select(id)).error?.code).toBe("42501");
    }
    const before = everything();
    expect((await out.rpc("group_code", { p_group: g.id })).data).toBeNull();
    for (const r of [
      await out.rpc("change_group_code", { p_group: g.id }),
      await out.rpc("remove_group_member", { p_group: g.id, p_user: A }),
      await out.rpc("set_group_points", { p_group: g.id, p_show: true, p_points: 1, p_points_week: 1 }),
      await out.rpc("share_group_book", { p_group: g.id, p_book: mine }),
    ])
      expect(r.error?.code).toBe("42501");
    await out.rpc("leave_group", { p_group: g.id });
    await out.rpc("unshare_group_book", { p_group: g.id, p_book: mine });
    for (const db of [connectorA, anon]) {
      for (const r of [
        await db.rpc("make_group", { p_name: "x", p_shown_name: "x" }),
        await db.rpc("join_group", { p_code: g.code, p_shown_name: "x" }),
        await db.rpc("leave_group", { p_group: g.id }),
        await db.rpc("group_code", { p_group: g.id }),
        await db.rpc("change_group_code", { p_group: g.id }),
        await db.rpc("remove_group_member", { p_group: g.id, p_user: B }),
        await db.rpc("set_group_points", { p_group: g.id, p_show: true, p_points: 1, p_points_week: 1 }),
        await db.rpc("refresh_group_points", { p_points: 1, p_points_week: 1 }),
        await db.rpc("share_group_book", { p_group: g.id, p_book: mine }),
        await db.rpc("unshare_group_book", { p_group: g.id, p_book: mine }),
      ])
        expect(r.error?.code).toBe("42501");
    }
    expect(everything()).toBe(before);
  });

  it("no table can be written directly, and a member cannot read the code or the wrong-code tries", async () => {
    const g = await group(a);
    await join(b, g.code, "Bea");
    const bk = book(B);
    const before = everything();
    for (const db of [a, b]) {
      expect((await db.from("study_groups").select("code")).error?.code).toBe("42501");
      expect((await db.from("study_groups").insert({ owner_id: B, name: "x", code: "x" })).error?.code).toBe("42501");
      expect((await db.from("study_groups").update({ name: "x" }).eq("id", g.id)).error?.code).toBe("42501");
      expect((await db.from("study_groups").delete().eq("id", g.id)).error?.code).toBe("42501");
      expect((await db.from("group_members").insert({ group_id: g.id, user_id: OUT, shown_name: "x" })).error?.code).toBe("42501");
      expect((await db.from("group_members").update({ points: 99 }).eq("group_id", g.id)).error?.code).toBe("42501");
      expect((await db.from("group_members").delete().eq("group_id", g.id)).error?.code).toBe("42501");
      expect((await db.from("group_books").insert({ group_id: g.id, user_id: B, book_id: bk, title: "x", ideas: [] })).error?.code).toBe("42501");
      expect((await db.from("group_books").delete().eq("group_id", g.id)).error?.code).toBe("42501");
      expect((await db.from("group_join_tries" as "group_books").select("*")).error?.code).toBe("42501");
    }
    expect((await b.rpc("group_code", { p_group: g.id })).data).toBeNull();
    expect((await b.rpc("change_group_code", { p_group: g.id })).error?.code).toBe("42501");
    expect((await b.rpc("remove_group_member", { p_group: g.id, p_user: A })).error?.code).toBe("42501");
    expect((await b.rpc("new_group_code" as "group_code", {} as never)).error).not.toBeNull();
    expect((await b.rpc("unshare_binned_book" as "group_code", {} as never)).error).not.toBeNull();
    expect((await b.rpc("group_caller" as "group_code", {} as never)).error).not.toBeNull();
    expect(everything()).toBe(before);
  });

  it("another person's, a binned or an unready book cannot be shared; nor one without ideas", async () => {
    const g = await group(a);
    const [theirs, binned, unready, empty] = [book(B), book(A), book(A), book(A, "Empty", 0)];
    psql(`update public.books set deleted_at = now() where id = '${binned}'; update public.books set status = 'processing' where id = '${unready}'`);
    for (const p_book of [theirs, binned, unready]) expect((await a.rpc("share_group_book", { p_group: g.id, p_book })).error?.code).toBe("42501");
    const none = await a.rpc("share_group_book", { p_group: g.id, p_book: empty });
    expect(failureOf(none.error!)).toBe("no_ideas");
    expect(count("public.group_books")).toBe(0);
  });

  it("sharing again replaces the copy; only active ideas, 200 at most; only your own copy can be taken back", async () => {
    const g = await group(a);
    await join(b, g.code, "Bea");
    const bk = book(A, "Long", 205);
    psql(`update public.lessons set status = 'archived' where book_id = '${bk}' and rank <= 2`);
    expect((await a.rpc("share_group_book", { p_group: g.id, p_book: bk })).data).toBe(200);
    expect(psql(`select ideas -> 0 ->> 'title' from public.group_books`)).toBe("Idea 3");
    psql(`update public.lessons set status = 'archived' where book_id = '${bk}' and rank > 5`);
    expect((await a.rpc("share_group_book", { p_group: g.id, p_book: bk })).data).toBe(3);
    expect(count("public.group_books")).toBe(1);
    await b.rpc("unshare_group_book", { p_group: g.id, p_book: bk });
    expect(count("public.group_books")).toBe(1);
    await a.rpc("unshare_group_book", { p_group: g.id, p_book: bk });
    expect(count("public.group_books")).toBe(0);
  });

  it("a book put in the bin, or deleted, stops being shared; putting it back does not share it again", async () => {
    const g = await group(a);
    const [one, two] = [book(A, "One"), book(A, "Two")];
    for (const p_book of [one, two]) await a.rpc("share_group_book", { p_group: g.id, p_book });
    expect((await a.from("books").update({ title: "One more" }).eq("id", one)).error).toBeNull();
    expect(count("public.group_books")).toBe(2);
    expect((await a.rpc("delete_book", { p_book_id: one })).error).toBeNull();
    expect(psql("select title from public.group_books")).toBe("Two");
    psql(`update public.books set deleted_at = now() where id = '${two}'; update public.books set deleted_at = null where id = '${two}'`);
    expect(count("public.group_books")).toBe(0);
  });

  it("a book shared while it is being put in the bin is not shared", async () => {
    const g = await group(a);
    const bk = book(A);
    const bin = await slowly(`update public.books set deleted_at = now() where id = '${bk}'`);
    const late = await a.rpc("share_group_book", { p_group: g.id, p_book: bk });
    await bin.done;
    expect(late.error?.code).toBe("42501");
    expect(count("public.group_books")).toBe(0);
  });

  it("a code that is being changed lets nobody in any more", async () => {
    const g = await group(a);
    const change = await slowly(`update public.study_groups set code = '${"Z".repeat(20)}' where id = '${g.id}'`);
    const late = await b.rpc("join_group", { p_code: g.code, p_shown_name: "Bea" });
    await change.done;
    expect(late).toMatchObject({ error: null, data: null });
    expect(count("public.group_members")).toBe(1);
  });

  it("leaving takes a person's copies and points along and ends their reading; others keep theirs", async () => {
    const g = await group(a);
    await join(b, g.code, "Bea");
    await join(c, g.code, "Cy");
    for (const [db, id] of [[a, A], [b, B], [c, C]] as const) await db.rpc("share_group_book", { p_group: g.id, p_book: book(id, `By ${id[0]}`) });
    await b.rpc("leave_group", { p_group: g.id });
    expect(await listGroups(b, B)).toEqual({ available: true, groups: [], cut: false });
    expect(psql("select string_agg(title, ',' order by title) from public.group_books")).toBe("By a,By c");
    expect(count("public.group_members")).toBe(2);
  });

  it("the owner leaving ends the group for all; the owner removes a member but never themselves, and the changed code shuts the old one out", async () => {
    const g = await group(a);
    const other = await group(b, "Other");
    await join(b, g.code, "Bea");
    await b.rpc("share_group_book", { p_group: g.id, p_book: book(B) });
    expect((await a.rpc("remove_group_member", { p_group: g.id, p_user: A })).error?.code).toBe("42501");
    expect((await a.rpc("remove_group_member", { p_group: other.id, p_user: B })).error?.code).toBe("42501");
    expect((await a.rpc("remove_group_member", { p_group: g.id, p_user: B })).error).toBeNull();
    expect(count("public.group_books")).toBe(0);
    const changed = await a.rpc("change_group_code", { p_group: g.id });
    expect(changed.data).toMatch(/^[0-9A-HJKMNP-TV-Z]{20}$/);
    expect(changed.data).not.toBe(g.code);
    expect(await join(b, g.code, "Bea")).toBeNull();
    await a.rpc("leave_group", { p_group: g.id });
    expect(psql("select string_agg(name, ',') from public.study_groups")).toBe("Other");
    expect(count(`public.group_members where group_id = '${g.id}'`)).toBe(0);
  });

  it("codes cannot be guessed: ten wrong ones an hour, then even the right one waits; wrong ones say nothing; another person is not stopped", async () => {
    const g = await group(a);
    for (let i = 0; i < 10; i++) expect(await join(out, `WRONG${i}`, "x")).toBeNull();
    const r = await out.rpc("join_group", { p_code: g.code, p_shown_name: "x" });
    expect(failureOf(r.error!)).toBe("too_many_tries");
    expect(count("public.group_members")).toBe(1);
    expect(await join(b, g.code, "Bea")).toBe(g.id);
    psql(`update public.group_join_tries set tried_at = now() - interval '61 minutes'`);
    expect(await join(out, g.code, "Dan")).toBe(g.id);
  });

  it("limits: ten groups a person, fifty people a group, also when presses come together; joining twice is one membership", async () => {
    const g = await group(a);
    expect(await join(a, g.code, "Again")).toBe(g.id);
    const many = await Promise.all(Array.from({ length: 15 }, (_, i) => a.rpc("make_group", { p_name: `G${i}`, p_shown_name: "A" })));
    expect(many.filter((m) => m.error).map((m) => failureOf(m.error!))).toEqual(Array(6).fill("too_many_groups"));
    expect(count(`public.group_members where user_id = '${A}'`)).toBe(10);
    const full = await group(b, "Full");
    psql(`insert into auth.users (id, email) select ('eeeeeeee-8888-0000-0000-' || lpad(n::text, 12, '0'))::uuid, n || '@full.test' from generate_series(1, 48) n;
      insert into public.group_members (group_id, user_id, shown_name) select '${full.id}', ('eeeeeeee-8888-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'x' from generate_series(1, 48) n`);
    try {
      const two = await Promise.all([c.rpc("join_group", { p_code: full.code, p_shown_name: "c" }), out.rpc("join_group", { p_code: full.code, p_shown_name: "d" })]);
      expect(two.filter((t) => t.error).map((t) => failureOf(t.error!))).toEqual(["full"]);
      expect(count(`public.group_members where group_id = '${full.id}'`)).toBe(50);
    } finally {
      psql(`delete from auth.users where email like '%@full.test'`);
    }
  });

  it("names are kept within bounds and points are never negative", async () => {
    for (const [p_name, p_shown_name] of [["", "x"], ["  ", "x"], ["x".repeat(61), "x"], ["x", " "], ["x", "x".repeat(41)]]) expect((await a.rpc("make_group", { p_name, p_shown_name })).error?.code).toBe("23514");
    expect(count("public.study_groups")).toBe(0);
    const g = await group(a);
    expect((await a.rpc("set_group_points", { p_group: g.id, p_show: true, p_points: -1, p_points_week: 0 })).error?.code).toBe("23514");
  });

  it("the screen brings shown points up to date, in no other group and for nobody else, and says when it could not", async () => {
    const [g, h] = [await group(a, "Shown"), await group(a, "Hidden")];
    await join(b, g.code, "Bea");
    await b.rpc("set_group_points", { p_group: g.id, p_show: true, p_points: 5, p_points_week: 5 });
    await a.rpc("set_group_points", { p_group: g.id, p_show: true, p_points: 1, p_points_week: 1 });
    const bk = book(A, "Mine");
    book(B, "Not mine");
    const got = await loadShared(a, A, pushing(a, 40, 4), "UTC");
    expect(got?.groups.find((x) => x.id === g.id)?.members.find((m) => m.userId === A)).toMatchObject({ points: 40, week: 4 });
    expect(got?.books).toEqual([{ id: bk, title: "Mine" }]);
    expect(Object.keys(got!.codes).sort()).toEqual([g.id, h.id].sort());
    expect(psql(`select string_agg(coalesce(points::text, '-'), ',' order by group_id = '${g.id}' desc, user_id) from public.group_members`)).toBe("40,5,-");
    const failed = await loadShared(a, A, () => Promise.reject(new Error("down")), "UTC");
    expect(failed).toMatchObject({ pointsFailed: true });
    expect((await loadShared(b, B, pushing(b, 5, 5), "UTC"))?.codes).toEqual({});
  });

  it("deleting an account removes the person's groups, copies, points and tries, and nothing of the others", async () => {
    const E = who("f");
    psql(`insert into auth.users (id, email) values ('${E}', 'e@groups.test'); insert into public.profiles (user_id) values ('${E}') on conflict do nothing`);
    const e = as(E);
    const [theirs, hers] = [await group(e, "Ends"), await group(a, "Stays")];
    await join(e, hers.code, "Eve");
    await join(a, theirs.code, "Ann");
    await join(e, "WRONG", "x");
    await e.rpc("share_group_book", { p_group: hers.id, p_book: book(E, "By Eve") });
    await a.rpc("share_group_book", { p_group: hers.id, p_book: book(A, "By Ann") });
    psql(`select public.purge_user_data('${E}'::uuid)`);
    expect(psql("select string_agg(name, ',') from public.study_groups")).toBe("Stays");
    expect(psql("select string_agg(title, ',') from public.group_books")).toBe("By Ann");
    expect(count(`public.group_members where user_id = '${E}'`) + count(`public.group_join_tries where user_id = '${E}'`)).toBe(0);
  });

  it("the file can be applied twice and keeps what is there", async () => {
    const g = await group(a);
    const before = everything();
    psql(readFileSync(FILE, "utf8"));
    expect(everything()).toBe(before);
    expect((await a.rpc("group_code", { p_group: g.id })).data).toBe(g.code);
    expect((await server.from("group_members").select("group_id")).data).toHaveLength(1);
  });
});
