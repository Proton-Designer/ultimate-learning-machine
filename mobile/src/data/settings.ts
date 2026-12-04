import { PROVIDERS, isProviderId, PROVIDER_IDS, type ProviderId } from "@/lib/ai/providers";
import { cleanAbout, type AboutYou } from "@/lib/self-mastery/own-context/fields";
import { loadAbout, saveAbout, type AboutState } from "@/lib/self-mastery/own-context/store";
import { getSelfMasterySettingsCore, saveSelfMasterySettingsCore } from "@/lib/self-mastery/session-settings-core";
import { validateSelfMasterySettings, type SelfMasterySessionSettings } from "@/lib/self-mastery/session-settings";

import type { Client } from "./client";

export { ABOUT_KEYS, ABOUT_LABELS, ABOUT_LIMITS, EMPTY_ABOUT, type AboutYou } from "@/lib/self-mastery/own-context/fields";
export { MAX_DAILY_NEW_LIMIT, MAX_SESSION_MINUTES, MIN_DAILY_NEW_LIMIT, MIN_SESSION_MINUTES, type SelfMasterySessionSettings } from "@/lib/self-mastery/session-settings";
export type { AboutState };

export const loadReviewSettings = (client: Client, userId: string) => getSelfMasterySettingsCore(client, userId);

export async function saveReviewSettings(client: Client, userId: string, input: SelfMasterySessionSettings): Promise<{ ok: true } | { ok: false; message: string }> {
  const invalid = validateSelfMasterySettings(input);
  if (invalid) return { ok: false, message: invalid };
  try {
    await saveSelfMasterySettingsCore(client, userId, input);
  } catch {
    // never the raw database text
    return { ok: false, message: "Couldn't save your settings. Try again." };
  }
  return { ok: true };
}

/** "unknown": it couldn't be read, which is never "empty". */
export const loadAboutYou = (client: Client, userId: string): Promise<AboutState | { available: "unknown" }> => loadAbout(client, userId).catch(() => ({ available: "unknown" as const }));

export async function saveAboutYou(client: Client, userId: string, input: AboutYou): Promise<{ ok: true; about: AboutYou } | { ok: false; message: string }> {
  const cleaned = cleanAbout(input);
  if (!cleaned.ok) return cleaned;
  try {
    await saveAbout(client, userId, cleaned.about);
  } catch {
    return { ok: false, message: "Couldn't save that. Try again." };
  }
  return { ok: true, about: cleaned.about };
}

export interface ProviderKey {
  id: ProviderId;
  label: string;
  /** Null: no key saved for this provider. */
  last4: string | null;
}

/** Which providers have a key saved. Only the last four characters are ever asked for: never the stored key. Null: couldn't be read (never "no keys"). */
export async function loadKeyStatuses(client: Client, userId: string): Promise<ProviderKey[] | null> {
  const { data, error } = await client.from("user_api_keys").select("provider, key_last4").eq("user_id", userId);
  if (error || !data) return null;
  const saved = new Map(data.filter((r) => isProviderId(r.provider)).map((r) => [r.provider, r.key_last4]));
  return PROVIDER_IDS.map((id) => ({ id, label: PROVIDERS[id].label, last4: saved.get(id) ?? null }));
}
