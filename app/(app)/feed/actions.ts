"use server";

import { requireUser, getProfile } from "@/lib/supabase/auth";
import { localDateString } from "@/lib/date-utils";
import { startTodaysSession } from "@/lib/self-mastery/session/build-session";
import { loadChoices } from "@/lib/self-mastery/feed/choices";

/**
 * The study session a feed answer belongs to. A review needs one (the database's submit_review checks it), and today's session is the one the Review screen
 * uses too: start_session resumes an unfinished session of the same local day instead of making a second one, so feed answers and Review answers of one day
 * land in the same session. "Today" comes from the person's stored time zone, never from the browser.
 */
export async function startFeedSession(): Promise<{ sessionId: string }> {
  const { supabase, userId } = await requireUser();
  const profile = await getProfile();
  const localDate = localDateString(new Date(), profile?.timezone ?? "UTC");
  const session = await startTodaysSession(supabase, localDate);
  if (session.userId !== userId) throw new Error("startFeedSession: the session is not this person's");
  return { sessionId: session.id };
}

/** One-tap choices for a feed question, asked for on a press. Null: none can be offered. `notFrom`: the feed's other questions, whose answers are not given away. */
export async function feedChoices(cardId: string, notFrom: string[]): Promise<string[] | null> {
  const { supabase, userId } = await requireUser();
  return loadChoices(supabase, userId, cardId, notFrom.slice(0, 50));
}
