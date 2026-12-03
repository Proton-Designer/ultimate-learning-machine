"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/auth";
import { findDisagreement, type SearchResult } from "@/lib/self-mastery/pairs/search";

/** "Look for disagreement". WHO comes from the session; the app chooses the pairs, so nothing is taken from the browser. */
export async function lookForDisagreement(): Promise<SearchResult> {
  const { supabase, userId } = await requireUser();
  const result = await findDisagreement(supabase, userId);
  if (result.status === "saved") revalidatePath("/library/concepts");
  return result;
}
