/**
 * Half characters and NULs, the two save paths whose tables come from later database files: "About you" and the label of a saved AI key
 * (the rest: integration/stored-text.itest.ts). REAL: the database, row rules, PostgREST, the app's own cleaning and saving. FAKED: the provider's
 * key check (nothing leaves this machine). Run by scripts/test-promotions.sh.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import { cleanAbout } from "@/lib/self-mastery/own-context/fields";
import { saveAbout } from "@/lib/self-mastery/own-context/store";
import type { Database } from "@/lib/supabase/database.types";

const CONTAINER = process.env.ULM_PR_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_PR_REST_PORT ?? 0);
const SECRET = process.env.ULM_PR_JWT_SECRET ?? "";
const A = "aaaaaaaa-7878-0000-0000-00000000000a";
const NUL = "\u0000";
const HALF = "\ud83d";
const straddling = (max: number) => "a".repeat(max - 1) + "\u{1F600}" + "aaaaa";

let dbA: SupabaseClient<Database>;
vi.mock("@/lib/supabase/auth", () => ({ requireUser: async () => ({ supabase: dbA, userId: A }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/ai/client", async (original) => ({ ...(await original<Record<string, unknown>>()), verifyKey: async () => ({ ok: true }) }));

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

beforeAll(() => {
  if (!CONTAINER) throw new Error("run through scripts/test-promotions.sh");
  psql(`insert into auth.users (id, email) values ('${A}', 'a@storedtext.test')`);
  psql(`insert into public.profiles (user_id) values ('${A}') on conflict do nothing; insert into public.user_settings (user_id) values ('${A}') on conflict do nothing`);
  dbA = new PostgrestClient<Database>(`http://127.0.0.1:${PORT}`, { headers: { Authorization: `Bearer ${signJwt(SECRET, { sub: A, role: "authenticated" })}` } }) as unknown as SupabaseClient<Database>;
  process.env.API_KEY_ENCRYPTION_SECRET = "stored-text-test-secret-of-32-characters-or-more";
});
afterAll(() => {
  if (CONTAINER) psql(`select public.purge_user_data('${A}'::uuid)`);
});

describe("half characters and NULs", () => {
  it("About you with a NUL and half a character is saved", async () => {
    const cleaned = cleanAbout({ role: `baker${NUL} ${HALF}`, businesses: "one shop", goals: "" });
    expect(cleaned.ok).toBe(true);
    if (!cleaned.ok) return;
    await saveAbout(dbA, A, cleaned.about);
    expect(psql(`select role from public.user_context where user_id = '${A}'`)).toBe("baker �");
  });

  it("an AI key whose label is cut inside an emoji and holds a NUL is saved", async () => {
    const { saveApiKey } = await import("@/app/(app)/settings/api-key-actions");
    const form = new FormData();
    form.set("provider", "openai");
    form.set("key", `sk-${"t".repeat(48)}`);
    form.set("label", `${NUL}${straddling(60)}`);
    expect(await saveApiKey(form)).toMatchObject({ ok: true });
    expect(psql(`select label = repeat('a', 59) from public.user_api_keys where user_id = '${A}'`)).toBe("t");
  });
});
