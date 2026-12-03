import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Ends the signed-in person's session. The normal call is global (it also signs out their other devices), and it asks the sign-in service.
 * If that service cannot be reached, auth-js returns an error and KEEPS the session in the browser, so the person would still be signed in
 * after pressing Sign out. In that case the session in this browser is dropped locally (no call to the service); the server-side session then
 * simply ends when its token does. Never throws.
 */
export async function endSession(auth: SupabaseClient["auth"]): Promise<void> {
  try {
    const { error } = await auth.signOut();
    if (!error) return;
  } catch {
    // treated like an error from the service
  }
  try {
    await auth.signOut({ scope: "local" });
  } catch {
    // nothing more can be done here
  }
}
