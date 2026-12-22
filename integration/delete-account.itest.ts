/**
 * Account deletion on a local throwaway stack (scripts/test-delete-account.sh).
 *
 * REAL: the database (schema + second migration, row security, purge_user_data), the auth service (sign-up, password check, sessions,
 * refresh tokens, the admin lookup), the API in front of the database, the app's own action, its server-key file, its password check,
 * and the app's own session client reading cookies. FAKED: Storage (in memory, behind the same address) and the cookie jar of one
 * browser. No AI, no real project.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signJwt, startGateway, type Gateway } from "./account-stack";
import { drainPendingStorageDeletions } from "@/lib/self-mastery/ingestion/storage-drain";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

const CONTAINER = process.env.ULM_DA_DB_CONTAINER ?? "";
const AUTH_PORT = Number(process.env.ULM_DA_AUTH_PORT ?? 0);
const REST_PORT = Number(process.env.ULM_DA_REST_PORT ?? 0);
const JWT_SECRET = process.env.ULM_DA_JWT_SECRET ?? "";
const PASSWORD = "correct-horse-battery-1";

// ---- one browser's cookies, read and written by the app's own session client ----------------------------------------------------
const jar = vi.hoisted(() => {
  const store = new Map<string, string>();
  return {
    store,
    getAll: () => [...store.entries()].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string, options?: { maxAge?: number }) => {
      if (value === "" || options?.maxAge === 0) store.delete(name);
      else store.set(name, value);
    },
  };
});
vi.mock("next/headers", () => ({ cookies: async () => jar }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

function psql(sql: string, role: "postgres" | "admin" = "postgres"): string {
  const args =
    role === "admin"
      ? ["exec", "-e", "PGPASSWORD=local-only", CONTAINER, "psql", "-h", "localhost", "-U", "supabase_admin", "-d", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql]
      : ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql];
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}

let gateway: Gateway;
let anonKey: string;
let anon: () => SupabaseClient;

interface Person {
  id: string;
  email: string;
  files: string[];
  /** a second device: its own session, signed in with the password */
  otherDevice: SupabaseClient;
}

const uuid = () => randomUUID();

/** Rows for a person in many tables (the ones the study loop and the settings fill), as the person (row security applies). */
function seed(userId: string): { files: string[] } {
  const b1 = uuid(), b2 = uuid(), sec = uuid(), chunk = uuid(), lesson = uuid(), card = uuid(), promo = uuid();
  const route = uuid(), place = uuid(), palace = uuid();
  const file1 = `${userId}/${b1}.pdf`;
  psql(`
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"${userId}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${userId}', true);
insert into public.books (id, title, status, file_path) values ('${b1}', 'Book one', 'ready', '${file1}');
insert into public.books (id, title, status) values ('${b2}', 'Half-finished upload', 'uploading');
insert into public.book_sections (id, book_id, title) values ('${sec}', '${b1}', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${b1}', '${sec}', 'chunk text');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote, mechanism) values ('${lesson}', '${b1}', '${sec}', '${chunk}', 'L', 'q', 'm');
insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${card}', '${lesson}', '${b1}', 'free_recall', 'Q?', 'A');
insert into public.card_states (card_id) values ('${card}');
do $$
declare s public.study_sessions; st jsonb;
begin
  s := public.start_session(current_date);
  st := jsonb_build_object('reps', 1, 'stability', 2.5, 'difficulty', 5, 'due_at', now() + interval '1 hour', 'state', 'learning', 'learning_steps', 1);
  perform public.submit_review('${card}', s.id, 3::smallint, 1200, null, null, null, st);
end $$;
insert into public.lesson_promotions (id, lesson_id, accepted_text) values ('${promo}', '${lesson}', 'Do it');
insert into public.lesson_verdicts (promotion_id, verdict) values ('${promo}', 'adopted');
insert into public.self_explanations (user_id, lesson_id, prompt) values (auth.uid(), '${lesson}', 'explain it');
insert into public.lessons (book_id, title, provenance_quote) values ('${b1}', 'L2', 'q');
insert into public.concept_matches (user_id, lesson_a, lesson_b, same, decided_by) select auth.uid(), least('${lesson}'::uuid, l.id), greatest('${lesson}'::uuid, l.id), true, 'ai' from public.lessons l where l.user_id = auth.uid() and l.id <> '${lesson}' limit 1;
insert into public.user_context (user_id, role) values (auth.uid(), 'owner');
insert into public.lesson_examples (user_id, lesson_id, example) values (auth.uid(), '${lesson}', 'for example');
insert into public.lesson_stories (user_id, lesson_id, title, story) values (auth.uid(), '${lesson}', 'A story', 'Once.');
insert into public.routes (id, user_id, name) values ('${route}', auth.uid(), 'Kitchen');
insert into public.route_places (id, user_id, route_id, position, name) values ('${place}', auth.uid(), '${route}', 1, 'Fridge');
insert into public.palaces (id, user_id, route_id, title, source, book_id) values ('${palace}', auth.uid(), '${route}', 'A palace', 'book', '${b1}');
insert into public.palace_spots (user_id, palace_id, route_id, place_id, lesson_id, item) values (auth.uid(), '${palace}', '${route}', '${place}', '${lesson}', 'An idea');
insert into public.palace_walks (user_id, palace_id, mode, total) values (auth.uid(), '${palace}', 'learn', 1);
insert into public.feed_seen (user_id, lesson_id) values (auth.uid(), '${lesson}');
insert into public.feature_opens (user_id, feature, day) values (auth.uid(), 'feed', current_date);
insert into public.pair_comparisons (user_id, lesson_a, lesson_b, verdict, reason_a, reason_b, print_a, print_b) select auth.uid(), least('${lesson}'::uuid, l.id), greatest('${lesson}'::uuid, l.id), 'disagree', 'one', 'two', repeat('a', 64), repeat('b', 64) from public.lessons l where l.user_id = auth.uid() and l.id <> '${lesson}' limit 1;
insert into public.pair_searches (user_id) values (auth.uid());
insert into public.podcast_episodes (user_id, lesson_id, lesson_ids, title, script) values (auth.uid(), '${lesson}', array['${lesson}']::uuid[], 'A part', 'A: Once.');
insert into public.user_api_keys (user_id, provider, encrypted_key, key_last4) values (auth.uid(), 'openai', 'ciphertext', 'abcd');
insert into public.push_subscriptions (endpoint, p256dh, auth_key) values ('https://push.invalid/${userId}', 'p', 'k');
select public.reader_save_position('${b1}', 120, null, now());
select public.enqueue_agent_job('self_mastery.answer_feedback', 'card', '${card}', '{"x":1}'::jsonb, 5);
insert into public.ingestion_jobs (book_id) values ('${b2}');
select public.consume_key_check();
commit;`);
  // the AI connector's rows: a client, a live token, its refresh token, an unused code and an audit row (written by the server, so not as the person)
  const tok = uuid(), client = `dacl-${userId}`;
  psql(`
insert into public.mcp_oauth_clients (client_id, client_name, redirect_uris) values ('${client}', 'Claude', array['https://app.example.com/cb']);
insert into public.mcp_access_tokens (id, user_id, token_hash, token_last4, scopes, client_kind) values ('${tok}', '${userId}', 'hash-token-${userId}', 'abcd', array['read','write'], 'mcp_oauth');
insert into public.mcp_oauth_refresh_tokens (token_hash, access_token_id, client_id, user_id) values ('hash-refresh-${userId}', '${tok}', '${client}', '${userId}');
insert into public.mcp_oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, code_challenge_method, scopes, expires_at) values ('hash-code-${userId}', '${client}', '${userId}', 'https://app.example.com/cb', 'c', 'S256', array['read'], now() + interval '1 hour');
insert into public.mcp_audit_log (user_id, token_id, tool_name, args, outcome, operation) values ('${userId}', '${tok}', 'read', '{}'::jsonb, 'ok', 'self_mastery.book.read');
insert into public.book_tests (id, user_id, book_id) values ('${tok}', '${userId}', '${b1}');
insert into public.book_test_questions (user_id, test_id, card_id, lesson_id, position) values ('${userId}', '${tok}', '${card}', '${lesson}', 1);
insert into public.book_recalls (user_id, id, book_id, written) values ('${userId}', '${tok}', '${b1}', 'from memory');
insert into public.book_recall_ideas (user_id, recall_id, lesson_id, mark) values ('${userId}', '${tok}', '${lesson}', 'partly');
insert into public.book_rankings (user_id, book_id, ranked_at, ideas) values ('${userId}', '${b1}', now(), 1);
insert into public.lesson_importance (user_id, book_id, lesson_id, tier, reason) values ('${userId}', '${b1}', '${lesson}', 'core', 'the rest hangs on it');
insert into public.book_goals (user_id, book_id, goal) values ('${userId}', '${b1}', 'Charisma');
insert into public.book_notes (user_id, book_id, body) values ('${userId}', '${b1}', 'Small steps');
insert into public.study_groups (id, owner_id, name, code) values ('${tok}', '${userId}', 'Readers', substr(md5('${tok}'), 1, 20));
insert into public.group_members (group_id, user_id, shown_name) values ('${tok}', '${userId}', 'Me');
insert into public.group_books (group_id, user_id, book_id, title, ideas) values ('${tok}', '${userId}', '${b1}', 'A book', '[]');
insert into public.group_join_tries (user_id) values ('${userId}');
insert into public.lesson_angles (user_id, lesson_id, kind, content) values ('${userId}', '${lesson}', 'analogy', '{"text":"like a lamp"}'::jsonb);
insert into public.lessons (id, user_id, book_id, title, provenance_quote) values ('${tok}', '${userId}', '${b1}', 'Second', 'q');
insert into public.book_prerequisites (user_id, book_id, found_at) values ('${userId}', '${b1}', now());
insert into public.lesson_prerequisites (user_id, book_id, lesson_id, needs_id) values ('${userId}', '${b1}', '${tok}', '${lesson}');
insert into public.concept_comparisons (user_id, anchor_id, stance, compared_at) values ('${userId}', '${lesson}', 'agree', now());
insert into public.comparison_reasons (user_id, anchor_id, lesson_id, reason) values ('${userId}', '${lesson}', '${lesson}', 'why');`);
  // files: the book's file, plus a file of the half-finished upload that no book row points to
  const orphan = `${userId}/${b2}.pdf`;
  gateway.objects.set(file1, Buffer.from("pdf bytes"));
  gateway.objects.set(orphan, Buffer.from("half uploaded"));
  return { files: [file1, orphan] };
}

async function newPerson(tag: string): Promise<Person> {
  const email = `${tag}-${uuid().slice(0, 8)}@example.test`;
  const { data, error } = await anon().auth.signUp({ email, password: PASSWORD });
  if (error || !data.user) throw new Error(`sign-up failed: ${error?.message}`);
  const id = data.user.id;
  const { files } = seed(id);
  const otherDevice = anon();
  const login = await otherDevice.auth.signInWithPassword({ email, password: PASSWORD });
  if (login.error) throw new Error(`sign-in failed: ${login.error.message}`);
  return { id, email, files, otherDevice };
}

/** This browser signs in through the app's own session client; its cookies land in the jar. */
async function signInThisDevice(p: Person) {
  jar.store.clear();
  const client = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, anonKey, {
    cookies: { getAll: () => jar.getAll(), setAll: (list) => list.forEach(({ name, value, options }) => jar.set(name, value, options)) },
  });
  const { error } = await client.auth.signInWithPassword({ email: p.email, password: PASSWORD });
  if (error) throw new Error(`sign-in failed: ${error.message}`);
}

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

async function run(fields: Record<string, string>): Promise<{ error?: string; redirect?: string }> {
  const { deleteMyAccount } = await import("@/app/(app)/settings/account-actions");
  try {
    const state = await deleteMyAccount({}, form(fields));
    return { error: state.error };
  } catch (e) {
    const m = /^NEXT_REDIRECT (.*)$/.exec(e instanceof Error ? e.message : "");
    if (m) return { redirect: m[1] };
    throw e;
  }
}

const userTables = () =>
  psql(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = c.relname and k.column_name = 'user_id') order by 1`).split("\n");

/** table -> number of rows of this person, for EVERY table that has a user_id column. */
function counts(userId: string): Record<string, number> {
  const tables = userTables();
  const out = psql(tables.map((t) => `select '${t}', count(*) from public.${t} where user_id = '${userId}'`).join(" union all "));
  return Object.fromEntries(out.split("\n").map((l) => l.split("|")).map(([t, n]) => [t, Number(n)]));
}
const total = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);
const userExists = (id: string) => psql(`select count(*) from auth.users where id = '${id}'`) === "1";
const pending = (id: string) => psql(`select count(*), count(distinct storage_path) from public.pending_storage_deletions where user_id = '${id}'`).split("|").map(Number) as [number, number];

/** Everything that must be exactly as it was after a refusal or a failure before the purge: every row, every file, the clean-up list, the other device's session. */
async function expectNothingChanged(p: Person, before: Record<string, number>) {
  expect(userExists(p.id)).toBe(true);
  expect(counts(p.id)).toEqual(before);
  expect(pending(p.id)).toEqual([0, 0]); // a live account's files are NEVER on the clean-up list
  // the REAL drain (what the ingestion route runs every minute) finds nothing to do for this person and every file is still stored
  await drainPendingStorageDeletions(createServiceRoleClient());
  for (const f of p.files) expect(gateway.objects.has(f)).toBe(true);
  expect(counts(p.id)).toEqual(before);
  // nobody was signed out (the other device can still renew its session)
  const refreshed = await p.otherDevice.auth.refreshSession();
  expect(refreshed.error).toBeNull();
}

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-delete-account.sh").not.toBe("");
  gateway = await startGateway({ auth: AUTH_PORT, rest: REST_PORT });
  anonKey = signJwt(JWT_SECRET, { role: "anon", aud: "authenticated" });
  process.env.NEXT_PUBLIC_SUPABASE_URL = gateway.url;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = anonKey;
  process.env.SUPABASE_SERVICE_ROLE_KEY = signJwt(JWT_SECRET, { role: "service_role", aud: "authenticated" });
  anon = () => createClient(gateway.url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterAll(async () => {
  await gateway?.stop();
});

describe("deleting an account, against the real database and auth service", () => {
  let A: Person, B: Person;
  let bBefore: Record<string, number>;
  const bFiles: string[] = [];

  it("sets up two people with data in many tables, files in Storage (one that no book points to), and a session on a second device", async () => {
    A = await newPerson("a");
    B = await newPerson("b");
    bFiles.push(...B.files);
    bBefore = counts(B.id);
    const aBefore = counts(A.id);
    expect(total(aBefore)).toBeGreaterThan(15);
    // the tables A has rows in: the more of them, the more the "all gone" check proves
    const filled = Object.entries(aBefore).filter(([, n]) => n > 0).map(([t]) => t);
    expect(filled).toEqual(expect.arrayContaining(["books", "lessons", "cards", "card_states", "reviews", "lesson_promotions", "lesson_verdicts", "self_explanations", "user_api_keys", "agent_jobs", "ingestion_jobs", "key_check_attempts", "push_subscriptions", "reader_positions", "study_sessions", "concept_matches", "user_context", "lesson_examples", "lesson_stories", "lesson_angles", "book_goals", "book_notes", "book_tests", "book_test_questions", "podcast_episodes", "book_recalls", "book_recall_ideas", "book_rankings", "lesson_importance", "book_prerequisites", "lesson_prerequisites", "concept_comparisons", "comparison_reasons", "pair_comparisons", "pair_searches", "group_members", "group_books", "group_join_tries", "routes", "route_places", "palaces", "palace_spots", "palace_walks"]));
    console.log(`account test: ${filled.length} tables hold rows of the person to be deleted: ${filled.join(", ")}`);
    await signInThisDevice(A);
    expect(jar.store.size).toBeGreaterThan(0);
  });

  it("a wrong typed confirmation changes nothing and does not even use a try", async () => {
    const r = await run({ password: PASSWORD, confirmation: "delete" });
    expect(r.error).toMatch(/Type DELETE MY ACCOUNT exactly/);
    expect(userExists(A.id)).toBe(true);
    expect(psql(`select count(*) from public.mcp_rate_limit_buckets where bucket_key = 'delete-account:${A.id}'`)).toBe("0");
  });

  it("a wrong password is refused, uses up a try, and changes nothing (rows, files, list, jobs, sessions)", async () => {
    const before = counts(A.id);
    const r = await run({ password: "not-the-password-1", confirmation: "DELETE MY ACCOUNT" });
    expect(r.error).toMatch(/password isn't right/);
    expect(psql(`select hits from public.mcp_rate_limit_buckets where bucket_key = 'delete-account:${A.id}'`)).toBe("1");
    await expectNothingChanged(A, before);
  });

  it("when Storage cannot be listed, nothing is deleted or changed and the person sees a clear message", async () => {
    gateway.fail.list = true;
    const before = counts(A.id);
    const r = await run({ password: PASSWORD, confirmation: "DELETE MY ACCOUNT" });
    gateway.fail.list = false;
    expect(r.error).toMatch(/couldn't read the list of your files\. Nothing was deleted or changed/);
    await expectNothingChanged(A, before);
  });

  it("a path in another person's folder, or with .., is refused by the database and NOTHING is deleted", async () => {
    const before = counts(A.id);
    const admin = createClient(gateway.url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    for (const bad of [[A.files[0]!, B.files[0]!], [`${A.id}/../${B.id}/x.pdf`], ["x.pdf"], [`${A.id}/ok.pdf`, ""]]) {
      const r = await admin.rpc("purge_user_data", { p_user_id: A.id, p_paths: bad });
      expect(r.error?.message ?? "").toMatch(/not inside the account's own folder/);
    }
    await expectNothingChanged(A, before);
  });

  it("when the purge fails, NOTHING is lost and nothing is queued: rows, files, jobs, the clean-up list and sessions are all as they were, and the real drain deletes nothing", async () => {
    psql(`create function public.da_block() returns trigger language plpgsql as $$ begin raise exception 'blocked for the test'; end $$;
          create trigger da_block before delete on auth.users for each row when (old.id = '${A.id}') execute function public.da_block();`, "admin");
    const before = counts(A.id);
    expect(before.ingestion_jobs).toBeGreaterThan(0);
    expect(before.agent_jobs).toBeGreaterThan(0);
    const r = await run({ password: PASSWORD, confirmation: "DELETE MY ACCOUNT" });
    expect(r.error).toMatch(/couldn't delete your account\. Nothing was deleted/);
    await expectNothingChanged(A, before);
    expect(counts(A.id).books).toBe(2);
    expect(counts(A.id).reviews).toBe(1);
    expect(psql(`select count(*) from public.agent_jobs where user_id = '${A.id}' and status = 'cancelled'`)).toBe("0"); // no job was cancelled
    // this device is still signed in: nothing signed it out
    expect(jar.store.size).toBeGreaterThan(0);
  });

  it("trying again works, even when a file was uploaded after the listing: success is a redirect to sign in, and the account is really gone", async () => {
    psql(`drop trigger da_block on auth.users; drop function public.da_block();`, "admin");
    // a file the person uploads from another tab AFTER the first listing and BEFORE the purge (the second listing must catch it)
    gateway.hooks.beforePurge = () => {
      gateway.objects.set(`${A.id}/late-upload.pdf`, Buffer.from("uploaded in between"));
      A.files.push(`${A.id}/late-upload.pdf`);
    };
    const r = await run({ password: PASSWORD, confirmation: "DELETE MY ACCOUNT", userId: B.id, user_id: B.id, id: B.id, email: B.email });
    gateway.hooks.beforePurge = undefined;
    expect(r).toEqual({ redirect: "/login?deleted=1" });
    expect(userExists(A.id)).toBe(false);
    // the auth service itself says there is no such account any more
    const admin = createClient(gateway.url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const lookup = await admin.auth.admin.getUserById(A.id);
    expect(lookup.data.user).toBeNull();
    expect(lookup.error).not.toBeNull();
  });

  it("every table with a user_id column is empty for the person, and the list of files is empty (all removed)", async () => {
    const after = counts(A.id);
    expect(Object.entries(after).filter(([, n]) => n > 0)).toEqual([]);
    expect(Object.keys(after).length).toBeGreaterThan(30);
    expect(pending(A.id)[0]).toBe(0);
  });

  it("every file of the person is gone from Storage, including the one no book pointed to and the one uploaded in between", () => {
    for (const f of A.files) expect(gateway.objects.has(f)).toBe(false);
    expect([...gateway.objects.keys()].filter((k) => k.startsWith(`${A.id}/`))).toEqual([]);
  });

  it("this device is signed out (cookies cleared) and the other device's session no longer works", async () => {
    expect([...jar.store.keys()].filter((k) => k.startsWith("sb-"))).toEqual([]);
    const refreshed = await A.otherDevice.auth.refreshSession();
    expect(refreshed.error).not.toBeNull();
    expect(refreshed.data.session).toBeNull();
    const signIn = await anon().auth.signInWithPassword({ email: A.email, password: PASSWORD });
    expect(signIn.error).not.toBeNull();
  });

  it("the try counter of the person is forgotten (it held their id)", () => {
    expect(psql(`select count(*) from public.mcp_rate_limit_buckets where bucket_key like '%${A.id}%'`)).toBe("0");
  });

  it("the AI connector's rows of the person are gone (tokens, refresh tokens, codes, audit rows), and the other person's are all still there", () => {
    for (const table of ["mcp_access_tokens", "mcp_oauth_refresh_tokens", "mcp_oauth_codes", "mcp_audit_log"]) {
      expect(psql(`select count(*) from public.${table} where user_id = '${A.id}'`), `${table} of the deleted person`).toBe("0");
      expect(psql(`select count(*) from public.${table} where user_id = '${B.id}'`), `${table} of the other person`).toBe("1");
    }
  });

  it("THE OTHER PERSON IS UNTOUCHED: same rows in every table, files still stored, can still sign in", async () => {
    expect(userExists(B.id)).toBe(true);
    expect(counts(B.id)).toEqual(bBefore);
    for (const f of bFiles) expect(gateway.objects.has(f)).toBe(true);
    const signIn = await anon().auth.signInWithPassword({ email: B.email, password: PASSWORD });
    expect(signIn.error).toBeNull();
  });
});

describe("the limit on tries, against the real counter", () => {
  it("five wrong passwords use up the tries; the sixth is refused even with the RIGHT password, and nothing is deleted", async () => {
    const C = await newPerson("c");
    await signInThisDevice(C);
    for (let i = 0; i < 5; i++) {
      const r = await run({ password: `wrong-password-${i}x`, confirmation: "DELETE MY ACCOUNT" });
      expect(r.error).toMatch(/password isn't right/);
    }
    const sixth = await run({ password: PASSWORD, confirmation: "DELETE MY ACCOUNT" });
    expect(sixth.error).toMatch(/Too many tries/);
    expect(userExists(C.id)).toBe(true);
    expect(total(counts(C.id))).toBeGreaterThan(15);
    expect(pending(C.id)[0]).toBe(0);
    for (const f of C.files) expect(gateway.objects.has(f)).toBe(true);
  });
});

describe("a signed-out caller", () => {
  it("is sent to sign in and nothing is touched", async () => {
    jar.store.clear();
    const before = gateway.log.length;
    const r = await run({ password: PASSWORD, confirmation: "DELETE MY ACCOUNT" });
    expect(r).toEqual({ redirect: "/login" });
    expect(gateway.log.length).toBe(before);
  });
});
