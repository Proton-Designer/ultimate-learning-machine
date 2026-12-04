"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/auth";
import { buildOfflinePack, type OfflinePack } from "@/lib/offline/pack";
import { SentList, saveKeptRatings, type SaveResult } from "@/lib/offline/save-ratings";

/** The person's own ideas, stories and due cards (with answers), asked for on a press in Settings. */
export async function getOfflinePack(): Promise<OfflinePack> {
  const { supabase, userId } = await requireUser();
  return buildOfflinePack(supabase, userId);
}

export type SendAnswer = SaveResult | { results: []; stopped: "other_person" };

/**
 * Saves ratings kept from practice without internet, for the signed-in person only. `owner` says whose download they were practised in: when that is not
 * the person of this session (another person signed in on this device, in another tab), nothing is looked at and nothing is saved.
 */
export async function saveOfflineRatings(owner: string, ratings: unknown): Promise<SendAnswer> {
  const { supabase, userId } = await requireUser();
  if (owner !== userId) return { results: [], stopped: "other_person" };
  const list = SentList.safeParse(ratings);
  if (!list.success) return { results: [], stopped: "failed" };
  const out = await saveKeptRatings(supabase, userId, list.data);
  if (out.results.some((r) => r.outcome === "saved")) {
    revalidatePath("/library");
    revalidatePath("/review");
  }
  return out;
}
