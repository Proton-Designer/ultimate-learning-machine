import "server-only";
import { cache } from "react";
import { getProfile, requireUser } from "@/lib/supabase/auth";
import { sureMisses } from "./weak-spots/rule";
import { loadWeakSpots } from "./weak-spots/store";

/** The signed-in person's weak spots that include a miss after "Sure" (card F15), from the same reading and rule as the Weak spots page. Throws when they can't be read. */
export const getSureMisses = cache(async () => {
  const { supabase, userId } = await requireUser();
  const profile = await getProfile();
  return sureMisses(await loadWeakSpots(supabase, userId, profile?.timezone ?? "UTC"));
});
