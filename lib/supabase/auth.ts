import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "./server";
import { LOGIN_PATH } from "@/lib/auth/route-access";

/**
 * The signed-in person for THIS request, or null. Memoized per request (React cache), so every page, layout and
 * action can check on its own without paying again. Reads the verified token claims (checked locally).
 */
export const getAuthedUser = cache(async () => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data) return null;
  const { claims } = data;
  if (typeof claims.sub !== "string" || claims.sub.length === 0) return null;
  return { id: claims.sub, email: typeof claims.email === "string" ? claims.email : null };
});

/**
 * For every private PAGE: the signed-in person, or a redirect to /login. A layout alone is not enough, because layouts
 * are not re-rendered on every client-side navigation, so each page asks for itself.
 */
export async function requirePageUser() {
  const user = await getAuthedUser();
  if (!user) redirect(LOGIN_PATH);
  return user;
}

/** For actions and route handlers: the person's own client (row security applies) and id, or throws. */
export async function requireUser() {
  const user = await getAuthedUser();
  if (!user) throw new Error("Not authenticated");
  const supabase = await createClient();
  return { supabase, userId: user.id };
}

/**
 * The caller's own profile row, created on first need. A database trigger on sign-up is the primary way a row
 * appears; this is the safety net (idempotent: an existing row is left untouched). Always the current user, never a parameter.
 */
export const getProfile = cache(async () => {
  const user = await getAuthedUser();
  if (!user) return null;
  const supabase = await createClient();

  const existing = await supabase.from("profiles").select("*").eq("user_id", user.id).maybeSingle();
  if (existing.data) return existing.data;

  await supabase.from("profiles").upsert({ user_id: user.id }, { onConflict: "user_id", ignoreDuplicates: true });
  const created = await supabase.from("profiles").select("*").eq("user_id", user.id).maybeSingle();
  return created.data;
});
