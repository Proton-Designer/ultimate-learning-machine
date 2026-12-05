/**
 * Memory palaces (database file 20261205000100) on a local throwaway database, as TWO different people, a connector session and a signed-out visitor
 * (scripts/test-promotions.sh).
 *
 * REAL: the database (row rules, foreign keys, limits), PostgREST, and the app's own palace code called with each caller's own database client.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { Database } from "@/lib/supabase/database.types";

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-7777-0000-0000-00000000000a";
const B = "bbbbbbbb-7777-0000-0000-00000000000b";
const id = (who: "a" | "b", k: number) => `${k.toString(16).padStart(8, "0")}-7777-4000-8000-0000000000${who}1`;
const FILE = "supabase/migrations/20261205000100_memory_palaces.sql";
const TABLES = ["routes", "route_places", "palaces", "palace_spots", "palace_walks"] as const;

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function psqlAs(user: string, sql: string): string {
  return psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${user}', true); ${sql}; commit;`);
}
const client = (claims: Record<string, string>) =>
  new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient<Database>;
const rows = (table: string, user: string) => psql(`select count(*) from public.${table} where user_id = '${user}'`);

let dbA: SupabaseClient<Database>;
let dbB: SupabaseClient<Database>;
let connectorA: SupabaseClient<Database>;
let anon: SupabaseClient<Database>;
let store: typeof import("@/lib/self-mastery/palaces/store");
let routeA = "";
let palaceA = "";

/** A book with two lessons (10, 11) for each person. */
function seed(user: string, who: "a" | "b") {
  psqlAs(user, `insert into public.books (id, title, status) values ('${id(who, 1)}', 'Book ${who}', 'ready')`);
  for (const k of [10, 11]) {
    psqlAs(
      user,
      `insert into public.book_sections (id, book_id, title) values ('${id(who, 100 + k)}', '${id(who, 1)}', 'S');
       insert into public.source_chunks (id, book_id, section_id, text) values ('${id(who, 200 + k)}', '${id(who, 1)}', '${id(who, 100 + k)}', 't');
       insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('${id(who, k)}', '${id(who, 1)}', '${id(who, 100 + k)}', '${id(who, 200 + k)}', 'Lesson ${k} ${who}', 'q')`,
    );
  }
}

beforeAll(async () => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@palace.test'), ('${B}', 'b@palace.test')`);
  seed(A, "a");
  seed(B, "b");
  dbA = client({ sub: A, role: "authenticated" });
  dbB = client({ sub: B, role: "authenticated" });
  connectorA = client({ sub: A, role: "authenticated", ulm_connector: "true" });
  anon = client({ role: "anon" });
  store = await import("@/lib/self-mastery/palaces/store");
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid); select public.purge_user_data('${B}'::uuid)`);
});

describe("palaces, as two people", () => {
  it("a route and a palace from a book: items on places in order, the extra one waiting", async () => {
    routeA = await store.createRoute(dbA, A, { name: "Kitchen", places: ["Washing machine", "Fridge"] });
    palaceA = await store.createPalace(dbA, A, {
      routeId: routeA,
      title: "Book a",
      source: "book",
      bookId: id("a", 1),
      items: [
        { item: "Attitude", lessonId: id("a", 10) },
        { item: "Priorities", lessonId: id("a", 11) },
        { item: "Health" },
      ],
    });
    const p = await store.loadPalace(dbA, A, palaceA);
    expect(p?.placed.map((x) => [x.place.name, x.spot?.item])).toEqual([
      ["Washing machine", "Attitude"],
      ["Fridge", "Priorities"],
    ]);
    expect(p?.unplaced.map((s) => s.item)).toEqual(["Health"]);
    expect((await store.listPalaces(dbA, A)).palaces).toMatchObject([{ id: palaceA, routeName: "Kitchen", spotCount: 3 }]);
  });

  it("a whole new order of places saves in one go, and the items move with their places", async () => {
    const before = (await store.loadRoute(dbA, A, routeA))!.places;
    await store.saveRoutePlaces(dbA, A, routeA, [{ id: before[1]!.id, name: "Fridge" }, { name: "Stove" }, { id: before[0]!.id, name: "Washing machine" }]);
    const p = await store.loadPalace(dbA, A, palaceA);
    expect(p?.placed.map((x) => [x.place.name, x.spot?.item ?? null])).toEqual([
      ["Fridge", "Priorities"],
      ["Stove", null],
      ["Washing machine", "Attitude"],
    ]);
  });

  it("an own list: no book", async () => {
    const own = await store.createPalace(dbA, A, { routeId: routeA, title: "Speech", source: "own", items: [{ item: "Open with a story" }] });
    expect((await store.loadPalace(dbA, A, own))?.source).toBe("own");
    await store.deletePalace(dbA, A, own);
  });

  it("nobody reads, changes or removes another person's rows, or builds on them", async () => {
    for (const t of TABLES) {
      expect((await dbB.from(t).select("*")).data).toEqual([]);
      expect((await dbB.from(t).delete().eq("user_id", A).select()).data).toEqual([]);
    }
    expect(await store.loadPalace(dbB, A, palaceA)).toBeNull();
    expect(await store.loadRoute(dbB, A, routeA)).toBeNull();
    await expect(store.createRoute(dbB, A, { name: "taken", places: [] })).rejects.toMatchObject({ code: "42501" });
    // B's own palace on A's route, or on A's book, or holding A's lesson: refused by the foreign keys
    await expect(store.createPalace(dbB, B, { routeId: routeA, title: "t", source: "own", items: [] })).rejects.toThrow(/no such route/);
    const routeB = await store.createRoute(dbB, B, { name: "B", places: ["Door"] });
    expect((await dbB.from("palaces").insert({ user_id: B, route_id: routeA, title: "t", source: "own" })).error?.code).toBe("23503");
    expect((await dbB.from("palaces").insert({ user_id: B, route_id: routeB, title: "t", source: "book", book_id: id("a", 1) })).error?.code).toBe("23503");
    await expect(store.createPalace(dbB, B, { routeId: routeB, title: "t", source: "own", items: [{ item: "x", lessonId: id("a", 10) }] })).rejects.toMatchObject({ code: "23503" });
    expect(rows("palaces", B)).toBe("0");
  });

  it("a connector session of the same person sees nothing and changes nothing", async () => {
    for (const t of TABLES) expect((await connectorA.from(t).select("*")).data).toEqual([]);
    await expect(store.createRoute(connectorA, A, { name: "by an app", places: [] })).rejects.toMatchObject({ code: "42501" });
    expect((await connectorA.from("palaces").update({ title: "by an app" }).eq("user_id", A).select()).data).toEqual([]);
    expect(psql(`select count(*) from public.palaces where title = 'by an app'`)).toBe("0");
  });

  it("a signed-out visitor has no rights at all", async () => {
    for (const t of TABLES) expect((await anon.from(t).select("*")).error?.code).toBe("42501");
    expect(psql(`select count(*) from information_schema.role_table_grants where grantee = 'anon' and table_name in ('${TABLES.join("','")}')`)).toBe("0");
  });

  it("the limits hold in the database too", async () => {
    expect((await dbA.from("palace_walks").insert({ user_id: A, palace_id: palaceA, mode: "recall", total: 2 })).error?.code).toBe("23514");
    expect((await dbA.from("palace_walks").insert({ user_id: A, palace_id: palaceA, mode: "recall", total: 2, recalled: 3 })).error?.code).toBe("23514");
    expect((await dbA.from("palace_spots").insert({ user_id: A, palace_id: palaceA, route_id: routeA, item: "x", image: "a picture" })).error?.code).toBe("23514");
    expect((await dbA.from("routes").insert({ user_id: A, name: "House", kind: "house" })).error?.code).toBe("23514");
    expect((await dbA.from("palace_walks").insert({ user_id: A, palace_id: palaceA, mode: "learn", direction: "backward", total: 2 })).error).toBeNull();
  });

  it("a route holding a palace cannot be deleted; removing a place or a lesson keeps the item", async () => {
    await expect(store.deleteRoute(dbA, A, routeA)).rejects.toMatchObject({ code: "23503" });
    const fridge = (await store.loadRoute(dbA, A, routeA))!.places.find((p) => p.name === "Fridge")!;
    await store.saveRoutePlaces(
      dbA,
      A,
      routeA,
      (await store.loadRoute(dbA, A, routeA))!.places.filter((p) => p.id !== fridge.id),
    );
    psql(`delete from public.lessons where id = '${id("a", 10)}'`);
    const p = await store.loadPalace(dbA, A, palaceA);
    expect(p?.unplaced.map((s) => s.item).sort()).toEqual(["Health", "Priorities"]);
    expect(p?.placed.find((x) => x.spot?.item === "Attitude")?.spot?.lessonId).toBeNull();
  });

  it("applying the file again keeps the rows and the rules", () => {
    const rules = () => psql(`select string_agg(tablename || '.' || policyname || ':' || permissive, ',' order by tablename, policyname) from pg_policies where tablename in ('${TABLES.join("','")}')`);
    const before = [rows("palace_spots", A), rules()];
    execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: readFileSync(FILE), stdio: ["pipe", "pipe", "pipe"] });
    expect([rows("palace_spots", A), rules()]).toEqual(before);
    expect(before[1]!.split(",")).toHaveLength(10);
  });

  it("a book's palace goes with the book; everything goes with the account, and the other person keeps theirs", () => {
    psql(`delete from public.books where id = '${id("a", 1)}'`);
    expect(rows("palaces", A)).toBe("0");
    expect(rows("routes", A)).toBe("1");
    psql(`select public.purge_user_data('${A}'::uuid)`);
    for (const t of TABLES) expect(rows(t, A)).toBe("0");
    expect(rows("routes", B)).toBe("1");
  });
});
