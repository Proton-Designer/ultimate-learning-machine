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
insert into public.user_api_keys (user_id, provider, encrypted_key, key_last4) values (auth.uid(), 'openai', 'ciphertext', 'abcd');
insert into public.push_subscriptions (endpoint, p256dh, auth_key) values ('https://push.invalid/${userId}', 'p', 'k');
select public.reader_save_position('${b1}', 120, null, now());
select public.enqueue_agent_job('self_mastery.answer_feedback', 'card', '${card}', '{"x":1}'::jsonb, 5);
insert into public.ingestion_jobs (book_id) values ('${b2}');
select public.consume_key_check();
commit;`);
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
    expect(filled).toEqual(expect.arrayContaining(["books", "lessons", "cards", "card_states", "reviews", "lesson_promotions", "lesson_verdicts", "self_explanations", "user_api_keys", "agent_jobs", "ingestion_jobs", "key_check_attempts", "push_subscriptions", "reader_positions", "study_sessions"]));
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

  it("a wrong password is refused, uses up a try, and deletes nothing", async () => {
    const before = counts(A.id);
    const r = await run({ password: "not-the-password-1", confirmation: "DELETE MY ACCOUNT" });
    expect(r.error).toMatch(/password isn't right/);
    expect(userExists(A.id)).toBe(true);
    expect(counts(A.id)).toEqual(before);
    expect(psql(`select hits from public.mcp_rate_limit_buckets where bucket_key = 'delete-account:${A.id}'`)).toBe("1");
    expect(pending(A.id)[0]).toBe(0); // the list is saved only after the password was right
  });

  it("when Storage cannot be listed, nothing is deleted and the person sees a clear message", async () => {
    gateway.fail.list = true;
    const before = counts(A.id);
    const r = await run({ password: PASSWORD, confirmation: "DELETE MY ACCOUNT" });
    gateway.fail.list = false;
    expect(r.error).toMatch(/get your files ready for removal/);
    expect(userExists(A.id)).toBe(true);
    expect(counts(A.id)).toEqual(before);
    expect(gateway.objects.has(A.files[0]!)).toBe(true);
  });

  it("when the purge fails, nothing is lost, the file list is already saved (once per file), and the message is clear", async () => {
    psql(`create function public.da_block() returns trigger language plpgsql as $$ begin raise exception 'blocked for the test'; end $$;
          create trigger da_block before delete on auth.users for each row when (old.id = '${A.id}') execute function public.da_block();`, "admin");
    const r = await run({ password: PASSWORD, confirmation: "DELETE MY ACCOUNT" });
    expect(r.error).toMatch(/couldn't finish deleting your account/);
    expect(userExists(A.id)).toBe(true);
    expect(counts(A.id).books).toBe(2);
    expect(counts(A.id).reviews).toBe(1);
    expect(pending(A.id)).toEqual([2, 2]); // the book's file and the half-finished upload's file, each once
    expect([...gateway.objects.keys()]).toEqual(expect.arrayContaining(A.files)); // no file removed while the account exists
    // this device is still signed in: nothing signed it out
    expect(jar.store.size).toBeGreaterThan(0);
  });

  it("trying again works: success is a redirect to sign in, and the account is really gone", async () => {
    psql(`drop trigger da_block on auth.users; drop function public.da_block();`, "admin");
    const r = await run({ password: PASSWORD, confirmation: "DELETE MY ACCOUNT", userId: B.id, user_id: B.id, id: B.id, email: B.email });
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

  it("every file of the person is gone from Storage, including the one no book pointed to", () => {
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
