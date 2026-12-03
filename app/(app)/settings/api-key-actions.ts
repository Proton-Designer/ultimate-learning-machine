"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/auth";
import { encryptSecret, isKeyStorageConfigured, last4 } from "@/lib/ai/encryption";
import { verifyKey } from "@/lib/ai/client";
import { consumeKeyCheck } from "@/lib/ai/key-check-limit";
import { alignAiPreferenceWithKeys } from "@/lib/ai/key-preference";
import { redactKey } from "@/lib/ai/redact-key";
import { isProviderId, validateKeyShape, PROVIDERS, type ProviderId, type ModelTier } from "@/lib/ai/providers";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";

/**
 * Which catalog model id to verify against. Defaults to "cheap" (the budget model) when the caller doesn't pick a tier,
 * so "Test key" and "Connect" verify the key and that exact model together.
 */
function resolveVerifyModel(provider: ProviderId, modelTier: ModelTier): string {
  return PROVIDERS[provider].models[modelTier];
}

/** A form field as text; anything that is not text (a missing field, a file) reads as empty. */
function formString(form: FormData, name: string): string {
  const value = form instanceof FormData ? form.get(name) : null;
  return typeof value === "string" ? value : "";
}

function isModelTier(value: unknown): value is ModelTier {
  return value === "cheap" || value === "capable";
}

/** A label is a short note for the person's own eyes; cut anything longer rather than store it. */
const MAX_LABEL_LENGTH = 60;

/**
 * Bring-your-own-key management.
 *
 * THE ONE RULE THIS FILE ENFORCES: no function here ever returns a key, in any form, to anything that reaches a
 * browser, and none writes one to a log. `KeyStatus` carries the last four characters and nothing else. The plaintext
 * exists only inside `saveApiKey`'s own stack frame, for as long as it takes to verify and encrypt, and any message that
 * came back from a provider is scrubbed of it before it is shown.
 *
 * EVERY ACTION CHECKS THE SESSION FIRST, before anything else happens: a key check calls an outside service, so a
 * signed-out request must not be able to cause one. Every check is counted against a per-person limit
 * (lib/ai/key-check-limit.ts) before the outside call is made.
 */

export interface KeyStatus {
  provider: ProviderId;
  last4: string;
  label: string | null;
  addedAt: string;
}

export interface KeyActionResult {
  ok: boolean;
  message: string;
}

/** What the Settings UI renders. Deliberately cannot express a full key. */
export async function getApiKeyStatuses(): Promise<KeyStatus[]> {
  const { supabase, userId } = await requireUser();
  const { data, error } = await supabase
    .from("user_api_keys")
    .select("provider, key_last4, label, created_at")
    .eq("user_id", userId);
  if (error || !data) return [];
  return data
    .filter((r) => isProviderId(r.provider as string))
    .map((r) => ({
      provider: r.provider as ProviderId,
      last4: r.key_last4 as string,
      label: (r.label as string | null) ?? null,
      addedAt: r.created_at as string,
    }));
}

/**
 * Verify the key with the provider BEFORE storing it. Storing first and discovering later is the worse order by a wide
 * margin: a mistyped key would sit there looking configured while the feature it unlocks silently never appears.
 */
export async function saveApiKey(form: FormData): Promise<KeyActionResult> {
  const { supabase, userId } = await requireUser();

  // The key travels inside a FormData on purpose: the Next.js dev server prints the arguments of a server action to its
  // log, and a FormData prints as an empty object, so a pasted key never lands in a terminal or a log file.
  const provider = formString(form, "provider");
  const rawKey = formString(form, "key");
  const label = formString(form, "label");
  const modelTier = formString(form, "modelTier") || "cheap";
  if (!isProviderId(provider)) return { ok: false, message: "Unknown provider." };
  if (!isModelTier(modelTier)) return { ok: false, message: "Unknown model tier." };
  if (!isKeyStorageConfigured()) {
    return {
      ok: false,
      message: "Key storage isn't configured on this deployment, so a key can't be saved securely yet.",
    };
  }

  const key = rawKey.trim();
  const shapeError = validateKeyShape(provider, key);
  if (shapeError) return { ok: false, message: shapeError };

  const permit = await consumeKeyCheck(supabase);
  if (!permit.allowed) return { ok: false, message: permit.message };

  const model = resolveVerifyModel(provider, modelTier);
  const check = await verifyKey(provider, key, model);
  if (!check.ok) {
    // Names the model so a retired or mistyped catalog id surfaces HERE, once, at setup, not as a silent failure inside
    // every real feature later. The provider's text is scrubbed of the key first.
    return { ok: false, message: `${redactKey(check.message ?? "That key didn't work.", key)} (tested against ${model})` };
  }

  const { error } = await supabase.from("user_api_keys").upsert(
    {
      user_id: userId,
      provider,
      encrypted_key: encryptSecret(key),
      key_last4: last4(key),
      label: cutWhole(storable(label).trim(), MAX_LABEL_LENGTH) || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,provider" },
  );
  if (error) return { ok: false, message: "Couldn't save that key. Try again." };

  // First key for a provider other than the default: make that the provider the AI features use (see key-preference.ts).
  await alignAiPreferenceWithKeys(supabase, userId);

  revalidatePath("/settings");
  revalidatePath("/library");
  return { ok: true, message: "Key saved and verified." };
}

/** Removing must be as easy as adding, and must actually delete the row. */
export async function removeApiKey(provider: string): Promise<KeyActionResult> {
  const { supabase, userId } = await requireUser();
  if (typeof provider !== "string" || !isProviderId(provider)) return { ok: false, message: "Unknown provider." };
  const { error } = await supabase
    .from("user_api_keys")
    .delete()
    .eq("user_id", userId)
    .eq("provider", provider);
  if (error) return { ok: false, message: "Couldn't remove that key. Try again." };
  await alignAiPreferenceWithKeys(supabase, userId); // if the chosen provider just lost its key and another has one, use that
  revalidatePath("/settings");
  revalidatePath("/library");
  return { ok: true, message: "Key removed. The features it enabled are switched off." };
}

/**
 * Re-check a stored key without the person re-pasting it. Keys get revoked.
 *
 * `resolveStoredUserKey` (lib/ai/resolve-key.ts) is used, not `resolveApiKey`, because it can only ever return the
 * caller's OWN stored key or nothing: there is no path from here to any other key. No stored key means no outside call.
 */
export async function testStoredKey(provider: string, modelTier: ModelTier = "cheap"): Promise<KeyActionResult> {
  const { supabase, userId } = await requireUser();
  if (typeof provider !== "string" || !isProviderId(provider)) return { ok: false, message: "Unknown provider." };
  if (!isModelTier(modelTier)) return { ok: false, message: "Unknown model tier." };
  const { resolveStoredUserKey } = await import("@/lib/ai/resolve-key");
  const key = await resolveStoredUserKey(supabase, userId, provider);
  if (!key) return { ok: false, message: "No key stored for this provider." };

  const permit = await consumeKeyCheck(supabase);
  if (!permit.allowed) return { ok: false, message: permit.message };

  const model = resolveVerifyModel(provider, modelTier);
  const check = await verifyKey(provider, key, model);
  return check.ok
    ? { ok: true, message: "Key is working." }
    : { ok: false, message: `${redactKey(check.message ?? "That key isn't working anymore.", key)} (tested against ${model})` };
}
