/**
 * Connector sessions cannot call ten database functions (card 14c1b), on a LOCAL throwaway database (scripts/test-connector-login.sh), as two people.
 *
 * REAL: the database with every migration file (this card's is `20261202000500_connector_function_guards.sql`), PostgREST, and the app's own
 * `mintSessionJwt` (which adds the claim the guard lines read). A person's OWN browser session is signed here without the claim; the server's service
 * key is signed as role service_role.
 *
 * For each function the same row is used twice, in this order: first the CONNECTOR session calls it (it must be refused with SQLSTATE 42501 and the
 * guard's text, and the database must be unchanged), then the person's OWN session calls it on the same row (it must work). So a refusal can only
 * come from the guard, and "works for the person" is proved on the paths the app really uses (delete, restore, finish a session, retry a book...).
 * The text of each definition is compared with the old one by __tests__/connector-function-guards.test.ts; here: owner, rights, security mode.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signJwt } from "../integration/fake-services";

const CONTAINER = process.env.ULM_CN_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_CN_REST_PORT ?? 0);
const SECRET = process.env.ULM_CN_JWT_SECRET ?? "";
const A = "aaaaaaaa-7777-0000-0000-0000000000a1";
const B = "bbbbbbbb-7777-0000-0000-0000000000b1";
const BOOK = (n: number) => `0000000${n}-7777-0000-0000-0000000000f1`;
const GUARD_TEXT = /not for connector sessions/;

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
}
const count = (sql: string) => Number(psql(sql));
const rest = (jwt: string) => new PostgrestClient(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${jwt}` } }) as unknown as SupabaseClient;

let cA: SupabaseClient; // the connector's session for A (minted by the app, carries the claim)
let pA: SupabaseClient; // A's own browser session (no claim)
let pB: SupabaseClient;
let service: SupabaseClient;

const book = (n: number, user: string, status = "ready", hidden = false) =>
  psql(`select set_config('request.jwt.claim.sub', '${user}', true); insert into public.books (id, user_id, title, status${hidden ? ", deleted_at" : ""}) values ('${BOOK(n)}', '${user}', 'guard book ${n}', '${status}'${hidden ? ", now()" : ""})`);

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-connector-login.sh").not.toBe("");
  Object.assign(process.env, { SUPABASE_LEGACY_JWT_SECRET: SECRET, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${PORT}`, NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-only-public-key" });
  const { mintSessionJwt } = await import("@/lib/mcp/session");
  psql(`delete from public.pending_storage_deletions where user_id in ('${A}', '${B}')`);
  psql(`insert into auth.users (id, aud, role, email) values ('${A}', 'authenticated', 'authenticated', 'fga@test.invalid'), ('${B}', 'authenticated', 'authenticated', 'fgb@test.invalid')`);
  cA = rest(await mintSessionJwt(A));
  pA = rest(signJwt(SECRET, { sub: A, role: "authenticated" }));
  pB = rest(signJwt(SECRET, { sub: B, role: "authenticated" }));
  service = rest(signJwt(SECRET, { role: "service_role" }));
});
afterAll(() => {
  // the table of files still to delete keeps its rows when a person is deleted (so the file can still be removed): clear ours, also after a failed run
  if (CONTAINER) psql(`delete from public.pending_storage_deletions where user_id in ('${A}', '${B}'); delete from auth.users where id in ('${A}', '${B}')`);
});

/** SQLSTATE 42501 and the guard's own text: the refusal comes from the guard line and from nothing else. */
function expectRefused(r: { error: { code?: string; message?: string } | null }, name: string) {
  expect(r.error, `${name}: a connector session is refused`).not.toBeNull();
  expect(r.error?.code, `${name}: SQLSTATE`).toBe("42501");
  expect(r.error?.message ?? "", name).toMatch(GUARD_TEXT);
  expect(r.error?.message ?? "", name).toContain(`${name}:`);
}

const NAMES = [
  "delete_book",
  "restore_book",
  "complete_session",
  "retry_book_ingestion",
  "unpark_ingestion_for_book",
  "confirm_storage_deleted",
  "cancel_book_agent_work",
  "mark_feedback_note_seen",
  "reader_save_position",
  "consume_key_check",
];
// each function's arguments, for the person's and the connector's call
const ARGS: Record<string, Record<string, unknown>> = {
  delete_book: { p_book_id: BOOK(1) },
  restore_book: { p_book_id: BOOK(2) },
  complete_session: { p_session_id: "00000000-7777-0000-0000-0000000000c1" },
  retry_book_ingestion: { p_book_id: BOOK(3) },
  unpark_ingestion_for_book: { p_book_id: BOOK(4) },
  confirm_storage_deleted: { p_storage_path: `${A}/guard-gone.epub` },
  cancel_book_agent_work: { p_book_id: BOOK(5) },
  mark_feedback_note_seen: { p_id: "00000000-7777-0000-0000-0000000000d1" },
  reader_save_position: { p_book_id: BOOK(6), p_word_index: 42, p_wpm: 300, p_client_updated_at: "2026-12-02T10:00:00Z" },
  consume_key_check: {},
};

describe("the ten functions: owner, rights and security mode are what the first files made them", () => {
  // from the older files: all granted to signed-in people and the server, except consume_key_check (signed-in people only); definer except two
  const DEFINER: Record<string, boolean> = { complete_session: false, reader_save_position: false };
  it.each(NAMES)("%s", (name) => {
    const q = (col: string) => psql(`select ${col} from pg_proc where pronamespace = 'public'::regnamespace and proname = '${name}'`);
    expect(count(`select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = '${name}'`), "defined once").toBe(1);
    expect(q("prosecdef::text"), "security mode").toBe(String(DEFINER[name] ?? true));
    expect(q("pg_get_userbyid(proowner)"), "owner is the owner of the untouched functions").toBe(psql(`select pg_get_userbyid(proowner) from pg_proc where proname = 'get_session_queue' and pronamespace = 'public'::regnamespace`));
    const priv = (role: string) => q(`has_function_privilege('${role}', oid, 'execute')::text`);
    expect(priv("authenticated"), "signed-in people may call it").toBe("true");
    expect(priv("anon"), "signed-out visitors may not").toBe("false");
    expect(priv("service_role"), "the server's key").toBe(name === "consume_key_check" ? "false" : "true");
    expect(q("coalesce(proacl::text, '')"), "nothing is granted to everyone (PUBLIC)").not.toMatch(/(^\{|,)=X/);
    if (name === "complete_session") expect(q("coalesce(proconfig::text, '')"), "no search_path of its own, as before").toBe("");
    else expect(q("proconfig::text"), "search_path as before").toBe("{\"search_path=public, pg_temp\"}");
  });
});

describe("a connector session is refused, the person's own session works, on the same row", () => {
  it("delete_book: the book stays, then the person can delete it", async () => {
    book(1, A);
    expectRefused(await cA.rpc("delete_book", ARGS.delete_book), "delete_book");
    expect(count(`select count(*) from public.books where id = '${BOOK(1)}'`), "the book is still there").toBe(1);
    const own = await pA.rpc("delete_book", ARGS.delete_book);
    expect(own.error).toBeNull();
    expect((own.data as { hard_deleted: boolean }).hard_deleted).toBe(true);
    expect(count(`select count(*) from public.books where id = '${BOOK(1)}'`)).toBe(0);
  });

  it("restore_book: a book the person deleted stays deleted, then the person can bring it back", async () => {
    book(2, A, "ready", true);
    expectRefused(await cA.rpc("restore_book", ARGS.restore_book), "restore_book");
    expect(count(`select count(*) from public.books where id = '${BOOK(2)}' and deleted_at is not null`), "still hidden").toBe(1);
    const own = await pA.rpc("restore_book", ARGS.restore_book);
    expect(own.error).toBeNull();
    expect(count(`select count(*) from public.books where id = '${BOOK(2)}' and deleted_at is null`), "back").toBe(1);
  });

  it("complete_session: the session stays open, then the person can finish it", async () => {
    psql(`insert into public.study_sessions (id, user_id, local_date) values ('${ARGS.complete_session.p_session_id}', '${A}', '2026-12-02')`);
    expectRefused(await cA.rpc("complete_session", ARGS.complete_session), "complete_session");
    expect(count(`select count(*) from public.study_sessions where id = '${ARGS.complete_session.p_session_id}' and ended_at is null`), "still open").toBe(1);
    const own = await pA.rpc("complete_session", ARGS.complete_session);
    expect(own.error).toBeNull();
    expect(count(`select count(*) from public.study_sessions where id = '${ARGS.complete_session.p_session_id}' and ended_at is not null`), "finished").toBe(1);
  });

  it("retry_book_ingestion: refused for the connector; for the person the function runs its own logic (a failed book whose file is gone answers file_gone)", async () => {
    psql(`select set_config('request.jwt.claim.sub', '${A}', true); insert into public.books (id, user_id, title, status, file_path) values ('${BOOK(3)}', '${A}', 'guard book 3', 'failed', '${A}/guard-failed.epub')`);
    expectRefused(await cA.rpc("retry_book_ingestion", ARGS.retry_book_ingestion), "retry_book_ingestion");
    const own = await pA.rpc("retry_book_ingestion", ARGS.retry_book_ingestion);
    expect(own.error).toBeNull();
    expect(own.data).toBe("file_gone");
    expect(count(`select count(*) from public.books where id = '${BOOK(3)}' and status = 'failed'`)).toBe(1);
  });

  it("unpark_ingestion_for_book: refused for the connector; the person's call answers a number", async () => {
    book(4, A);
    expectRefused(await cA.rpc("unpark_ingestion_for_book", ARGS.unpark_ingestion_for_book), "unpark_ingestion_for_book");
    const own = await pA.rpc("unpark_ingestion_for_book", ARGS.unpark_ingestion_for_book);
    expect(own.error).toBeNull();
    expect(own.data).toBe(0);
  });

  it("confirm_storage_deleted: the record stays, then the person can clear it", async () => {
    psql(`insert into public.pending_storage_deletions (storage_path, user_id) values ('${A}/guard-gone.epub', '${A}')`);
    expectRefused(await cA.rpc("confirm_storage_deleted", ARGS.confirm_storage_deleted), "confirm_storage_deleted");
    expect(count(`select count(*) from public.pending_storage_deletions where user_id = '${A}'`), "the record is still there").toBe(1);
    const own = await pA.rpc("confirm_storage_deleted", ARGS.confirm_storage_deleted);
    expect(own.error).toBeNull();
    expect(count(`select count(*) from public.pending_storage_deletions where user_id = '${A}'`)).toBe(0);
  });

  it("cancel_book_agent_work: a book in processing stays in processing, then the person can cancel", async () => {
    book(5, A, "processing");
    expectRefused(await cA.rpc("cancel_book_agent_work", ARGS.cancel_book_agent_work), "cancel_book_agent_work");
    expect(count(`select count(*) from public.books where id = '${BOOK(5)}' and status = 'processing'`), "still processing").toBe(1);
    const own = await pA.rpc("cancel_book_agent_work", ARGS.cancel_book_agent_work);
    expect(own.error).toBeNull();
    expect(count(`select count(*) from public.books where id = '${BOOK(5)}' and status = 'failed'`), "cancelled").toBe(1);
  });

  it("mark_feedback_note_seen: refused for the connector; the person's call answers a number", async () => {
    expectRefused(await cA.rpc("mark_feedback_note_seen", ARGS.mark_feedback_note_seen), "mark_feedback_note_seen");
    const own = await pA.rpc("mark_feedback_note_seen", ARGS.mark_feedback_note_seen);
    expect(own.error).toBeNull();
    expect(own.data).toBe(0);
  });

  it("reader_save_position: no reading position is written for the connector, then the person can save one", async () => {
    book(6, A);
    expectRefused(await cA.rpc("reader_save_position", ARGS.reader_save_position), "reader_save_position");
    expect(count(`select count(*) from public.reader_positions where user_id = '${A}'`), "nothing saved").toBe(0);
    const own = await pA.rpc("reader_save_position", ARGS.reader_save_position);
    expect(own.error).toBeNull();
    expect(own.data).toBe(42);
    expect(count(`select count(*) from public.reader_positions where user_id = '${A}' and word_index = 42`)).toBe(1);
  });

  it("consume_key_check: the person's allowance is not used up by the connector, then the person's own call uses one", async () => {
    expectRefused(await cA.rpc("consume_key_check"), "consume_key_check");
    expect(count(`select count(*) from public.key_check_attempts where user_id = '${A}'`), "no try counted").toBe(0);
    const own = await pA.rpc("consume_key_check");
    expect(own.error).toBeNull();
    expect((own.data as { allowed: boolean }).allowed).toBe(true);
    expect(count(`select count(*) from public.key_check_attempts where user_id = '${A}'`)).toBe(1);
  });
});

describe("the server's key and the other person are not refused by the guard", () => {
  it.each(NAMES)("%s: the server's service key gets the function's own answer, never the guard's", async (name) => {
    const r = await service.rpc(name, ARGS[name]);
    expect(r.error?.message ?? "", name).not.toMatch(GUARD_TEXT);
  });
  it("another person's own session gets the function's own answer on A's book (not found), not the guard's", async () => {
    book(7, A);
    const r = await pB.rpc("delete_book", { p_book_id: BOOK(7) });
    expect(r.error?.message ?? "").not.toMatch(GUARD_TEXT);
    expect(r.error?.message ?? "").toMatch(/not found for caller/);
    expect(count(`select count(*) from public.books where id = '${BOOK(7)}'`)).toBe(1);
  });
});

describe("what counts as a connector session", () => {
  const sessionWith = (extra: Record<string, unknown>) => rest(signJwt(SECRET, { sub: A, role: "authenticated", ...extra }));
  it("the claim as the text 'true' counts too", async () => {
    expectRefused(await sessionWith({ ulm_connector: "true" }).rpc("consume_key_check"), "consume_key_check");
  });
  it("a session whose claim is false is a person's own session (allowed)", async () => {
    const r = await sessionWith({ ulm_connector: false }).rpc("consume_key_check");
    expect(r.error).toBeNull();
  });
});
