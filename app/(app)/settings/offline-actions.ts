"use server";

import { requireUser } from "@/lib/supabase/auth";
import { buildOfflinePack, type OfflinePack } from "@/lib/offline/pack";

/** The person's own ideas, stories and due cards (with answers), asked for on a press in Settings. */
export async function getOfflinePack(): Promise<OfflinePack> {
  const { supabase, userId } = await requireUser();
  return buildOfflinePack(supabase, userId);
}
