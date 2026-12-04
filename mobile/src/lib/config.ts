// Public values only: the Supabase address and its public (anon) key are in every web page too.
// They come from mobile/.env (not committed); see mobile/README.md.
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";
/** The web app, for the few jobs that need the server (AI, key storage). */
export const WEB_URL = (process.env.EXPO_PUBLIC_ULM_URL ?? "https://ulm-gamma.vercel.app").replace(/\/$/, "");
export const configMissing = !SUPABASE_URL || !SUPABASE_ANON_KEY;
