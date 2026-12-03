"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/auth";
import { cleanAbout, type AboutYou } from "@/lib/self-mastery/own-context/fields";
import { loadAbout, saveAbout, type AboutState } from "@/lib/self-mastery/own-context/store";

/** Settings > About you. WHO comes from the session first; no person id is taken. */

export async function getAboutYou(): Promise<AboutState | { available: "unknown" }> {
  const { supabase, userId } = await requireUser();
  try {
    return await loadAbout(supabase, userId);
  } catch {
    return { available: "unknown" };
  }
}

export async function saveAboutYou(input: AboutYou): Promise<{ ok: true; about: AboutYou } | { ok: false; message: string }> {
  const { supabase, userId } = await requireUser();
  const cleaned = cleanAbout(input);
  if (!cleaned.ok) return cleaned;
  try {
    await saveAbout(supabase, userId, cleaned.about);
  } catch {
    // never the raw database text
    return { ok: false, message: "Couldn't save that. Try again." };
  }
  revalidatePath("/settings");
  revalidatePath("/library/[bookId]", "page");
  return { ok: true, about: cleaned.about };
}
