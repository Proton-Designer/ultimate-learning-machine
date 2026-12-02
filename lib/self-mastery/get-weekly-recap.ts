import { cache } from "react";
import { requireUser } from "@/lib/supabase/auth";
import { getWeeklyRecap, type WeeklyRecap } from "./weekly-recap";

/** The signed-in person's recap for the library page, or null when it could not be worked out (the page then says so; it never fails because of it). */
export const getWeeklyRecapForCaller = cache(async (): Promise<WeeklyRecap | null> => {
  const { supabase, userId } = await requireUser();
  try {
    return await getWeeklyRecap(supabase, userId, new Date());
  } catch {
    return null;
  }
});
