// The web's sign-in helpers, on the phone: who is signed in is the app's own stored session. Every read and write still goes through the row rules.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { phoneClient } from "./supabase-server";

type Person = { id: string; email: string | null };

export async function getAuthedUser(): Promise<Person | null> {
  const { data, error } = await phoneClient().auth.getSession();
  if (error) throw error;
  const user = data.session?.user;
  return user ? { id: user.id, email: user.email ?? null } : null;
}

export async function requireUser(): Promise<{ supabase: SupabaseClient<Database>; userId: string }> {
  const user = await getAuthedUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase: phoneClient(), userId: user.id };
}

/** A phone screen has no redirect of the web's kind: signed out, the tabs already send the person to sign-in. */
export async function requirePageUser(): Promise<Person> {
  const user = await getAuthedUser();
  if (!user) throw new Error("Not authenticated");
  return user;
}

/** The person's own profile row, created on first need, as on the web. */
export async function getProfile(): Promise<Database["public"]["Tables"]["profiles"]["Row"] | null> {
  const user = await getAuthedUser();
  if (!user) return null;
  const client = phoneClient();
  const existing = await client.from("profiles").select("*").eq("user_id", user.id).maybeSingle();
  if (existing.data) return existing.data;
  if (existing.error) throw existing.error;
  await client.from("profiles").upsert({ user_id: user.id }, { onConflict: "user_id", ignoreDuplicates: true });
  const created = await client.from("profiles").select("*").eq("user_id", user.id).maybeSingle();
  return created.data;
}
