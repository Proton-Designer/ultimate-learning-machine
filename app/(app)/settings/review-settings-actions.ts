"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/auth";
import { getSelfMasterySettingsCore, saveSelfMasterySettingsCore } from "@/lib/self-mastery/session-settings-core";
import { validateSelfMasterySettings, type SelfMasterySessionSettings } from "@/lib/self-mastery/session-settings";

/** New cards per day and the daily session length. */
export async function getReviewSettings(): Promise<SelfMasterySessionSettings> {
  const { supabase, userId } = await requireUser();
  return getSelfMasterySettingsCore(supabase, userId);
}

export async function saveReviewSettings(input: SelfMasterySessionSettings): Promise<{ ok: true } | { ok: false; message: string }> {
  // The session is checked first, and the values are validated before anything is written: this is a public server
  // action, not just the form's backend.
  const { supabase, userId } = await requireUser();
  const invalid = validateSelfMasterySettings(input);
  if (invalid) return { ok: false, message: invalid };
  try {
    await saveSelfMasterySettingsCore(supabase, userId, input);
  } catch {
    // Never the raw database text: it is not for the person's eyes.
    return { ok: false, message: "Couldn't save your settings. Try again." };
  }
  revalidatePath("/library");
  revalidatePath("/review");
  revalidatePath("/settings");
  return { ok: true };
}
