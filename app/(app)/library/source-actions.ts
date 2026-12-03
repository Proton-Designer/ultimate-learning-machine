"use server";

import { requireUser } from "@/lib/supabase/auth";
import { INGESTION_UNAVAILABLE_MESSAGE, isIngestionAvailable } from "@/lib/self-mastery/ingestion-availability";
import { textFromLink } from "@/lib/self-mastery/sources/from-link";
import type { LinkText } from "@/lib/self-mastery/sources/rules";

/** Reads one link for "Add a book" (card F19). Signed-in people only; nothing is stored here: the text goes back to the screen and is added like a file. */
export async function readLink(link: string): Promise<LinkText> {
  await requireUser();
  // the same condition as for an upload: without book processing nothing can be added, so nothing is fetched
  if (!(await isIngestionAvailable())) return { ok: false, message: INGESTION_UNAVAILABLE_MESSAGE };
  return textFromLink(link);
}
