"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/auth";
import { saveAiSettingsCore, saveReminderTimeCore } from "@/lib/settings/ai-reminder";
import type { AiSettingsInput } from "@/lib/settings/ai-reminder-rules";

type Result = { ok: true } | { ok: false; message: string };

/** The monthly AI cap and the provider/model every AI button uses. A public server action: checked again on the server, and it never throws. */
export async function saveAiSettings(input: AiSettingsInput): Promise<Result> {
  const { supabase, userId } = await requireUser();
  try {
    const out = await saveAiSettingsCore(supabase, userId, input);
    if (out.ok) revalidatePath("/settings");
    return out;
  } catch {
    return { ok: false, message: "Couldn't save your AI settings. Try again." };
  }
}

/** The daily reminder time ("HH:MM", the person's own time zone). */
export async function saveReminderTime(time: string): Promise<Result> {
  const { supabase, userId } = await requireUser();
  try {
    const out = await saveReminderTimeCore(supabase, userId, time);
    if (out.ok) revalidatePath("/settings");
    return out;
  } catch {
    return { ok: false, message: "Couldn't save the reminder time. Try again." };
  }
}
