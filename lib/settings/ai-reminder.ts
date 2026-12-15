import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_MONTHLY_SPEND_CAP_USD } from "@/lib/ai/monthly-spend-cap";
import { getAiPreference, setAiPreference } from "@/lib/ai/preferences";
import { PROVIDER_IDS, PROVIDERS, isProviderId, type ModelTier, type ProviderId } from "@/lib/ai/providers";
import { MAX_CAP_USD, MIN_CAP_USD, validateAiSettings, validateReminderTime, type AiSettingsInput } from "./ai-reminder-rules";

/** What Settings shows for the AI cap, the chosen provider and model, and the daily reminder time. */
export interface AiReminderState {
  capUsd: number;
  provider: ProviderId;
  modelTier: ModelTier;
  /** Providers the person has a key for: only those can be chosen (a choice without a key makes every AI button fail). */
  connected: ProviderId[];
  models: Record<ProviderId, { label: string; cheap: string; capable: string }>;
  /** "HH:MM", the person's own time zone. */
  reminderTime: string;
  /** The chosen provider could not be read: the picker is shown read-only rather than guessing. */
  preferenceUnreadable: boolean;
}

export const MODELS = Object.fromEntries(
  PROVIDER_IDS.map((id) => [id, { label: PROVIDERS[id].label, cheap: PROVIDERS[id].models.cheap, capable: PROVIDERS[id].models.capable }]),
) as AiReminderState["models"];

export async function loadAiReminder(supabase: SupabaseClient, userId: string): Promise<AiReminderState> {
  const [profile, settings, keys, pref] = await Promise.all([
    supabase.from("profiles").select("ai_monthly_spend_cap_usd").eq("user_id", userId).maybeSingle(),
    supabase.from("user_settings").select("notification_time").eq("user_id", userId).maybeSingle(),
    supabase.from("user_api_keys").select("provider").eq("user_id", userId),
    getAiPreference(supabase, userId),
  ]);
  const cap = Number(profile.data?.ai_monthly_spend_cap_usd ?? DEFAULT_MONTHLY_SPEND_CAP_USD);
  const time = String(settings.data?.notification_time ?? "19:00:00").slice(0, 5);
  const connected = (keys.data ?? []).map((r) => String(r.provider)).filter(isProviderId);
  return {
    capUsd: Number.isFinite(cap) ? cap : DEFAULT_MONTHLY_SPEND_CAP_USD,
    provider: pref.ok ? pref.preference.provider : "deepseek",
    modelTier: pref.ok ? pref.preference.modelTier : "cheap",
    connected: PROVIDER_IDS.filter((id) => connected.includes(id)),
    models: MODELS,
    reminderTime: time,
    preferenceUnreadable: !pref.ok,
  };
}

/** Saves the cap and the provider/model. Returns a plain message for the person, never the database text. */
export async function saveAiSettingsCore(supabase: SupabaseClient, userId: string, input: AiSettingsInput): Promise<{ ok: true } | { ok: false; message: string }> {
  const invalid = validateAiSettings(input);
  if (invalid) return { ok: false, message: invalid };
  const { data: keys, error: keysError } = await supabase.from("user_api_keys").select("provider").eq("user_id", userId);
  if (keysError) return { ok: false, message: "Couldn't save your AI settings. Try again." };
  if (!(keys ?? []).some((k) => k.provider === input.provider)) return { ok: false, message: `Add a ${PROVIDERS[input.provider].label} key first (AI keys, below).` };
  const capSave = await supabase.from("profiles").update({ ai_monthly_spend_cap_usd: input.capUsd }).eq("user_id", userId);
  if (capSave.error) return { ok: false, message: "Couldn't save your AI settings. Try again." };
  const pref = await setAiPreference(supabase, userId, { provider: input.provider, modelTier: input.modelTier });
  if (!pref.ok) return { ok: false, message: "Couldn't save your AI settings. Try again." };
  return { ok: true };
}

export async function saveReminderTimeCore(supabase: SupabaseClient, userId: string, time: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const invalid = validateReminderTime(time);
  if (invalid) return { ok: false, message: invalid };
  const ensure = await supabase.from("user_settings").upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });
  if (ensure.error) return { ok: false, message: "Couldn't save the reminder time. Try again." };
  const { error } = await supabase.from("user_settings").update({ notification_time: `${time}:00` }).eq("user_id", userId);
  if (error) return { ok: false, message: "Couldn't save the reminder time. Try again." };
  return { ok: true };
}

export { MIN_CAP_USD, MAX_CAP_USD };
