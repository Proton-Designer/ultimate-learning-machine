import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAiPreference, setAiPreference } from "./preferences";
import { PROVIDER_IDS, isProviderId } from "./providers";
import { resolveStoredUserKey } from "./resolve-key";

/**
 * Keeps the person's chosen AI provider pointing at a provider they actually have a key for. With no choice made the
 * app defaults to DeepSeek, so someone who connects only an OpenAI or Claude key would otherwise be told "add a key" by
 * every AI feature. Only acts when the CURRENT choice has no stored key (a state where nothing AI can work anyway): a
 * choice that works is never changed, so content never moves to a provider the person did not pick.
 *
 * Best effort and silent: the key itself is saved or removed either way, and this never throws.
 */
export async function alignAiPreferenceWithKeys(supabase: SupabaseClient, userId: string): Promise<void> {
  try {
    const pref = await getAiPreference(supabase, userId);
    if (!pref.ok) return; // cannot tell what the choice is: change nothing
    if (await resolveStoredUserKey(supabase, userId, pref.preference.provider)) return; // the current choice works
    const { data, error } = await supabase.from("user_api_keys").select("provider").eq("user_id", userId);
    if (error || !data) return;
    const stored = data.map((r) => r.provider as string).filter(isProviderId);
    const next = PROVIDER_IDS.find((id) => stored.includes(id));
    if (!next) return;
    await setAiPreference(supabase, userId, { provider: next, modelTier: pref.preference.modelTier });
  } catch {
    // keys are saved either way
  }
}
