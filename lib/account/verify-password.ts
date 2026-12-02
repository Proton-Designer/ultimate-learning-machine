import { createClient } from "@supabase/supabase-js";

/**
 * Checks the CURRENT password of the person who is signed in, by signing in once with it on a throwaway client that keeps no
 * session of its own (no cookies, no storage), then ending that session at once. Uses the public (anon) key only: the server key
 * is never involved in checking a password. The answer is true only when the auth service signs in the SAME person (same id).
 * Throws when the auth service cannot be asked; false for a wrong password.
 */
export async function verifyCurrentPassword(email: string, password: string, expectedUserId: string): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("the auth service is not configured");
  const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    // 400 invalid credentials = a wrong password; anything else (429, 5xx, network) means we could not find out
    if (error.status === 400 || (error as { code?: string }).code === "invalid_credentials") return false;
    throw new Error(error.message);
  }
  const sameAccount = data.user?.id === expectedUserId;
  await client.auth.signOut({ scope: "local" }).catch(() => undefined);
  return sameAccount;
}
