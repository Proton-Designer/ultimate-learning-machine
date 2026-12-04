"use server";

import { requireUser } from "@/lib/supabase/auth";
import { INGESTION_UNAVAILABLE_MESSAGE, isIngestionAvailable } from "@/lib/self-mastery/ingestion-availability";
import { textFromLink } from "@/lib/self-mastery/sources/from-link";
import { feedFromLink, transcriptFromLink, type FeedResult } from "@/lib/self-mastery/sources/from-podcast";
import type { LinkText } from "@/lib/self-mastery/sources/rules";

/** Reads one link for "Add a book" (card F19). Signed-in people only; nothing is stored here: the text goes back to the screen and is added like a file. */
export async function readLink(link: string): Promise<LinkText> {
  await requireUser();
  // the same condition as for an upload: without book processing nothing can be added, so nothing is fetched
  if (!(await isIngestionAvailable())) return { ok: false, message: INGESTION_UNAVAILABLE_MESSAGE };
  return textFromLink(link);
}

/** The episodes of a podcast's feed that publish a transcript (list row 5). Nothing is stored. */
export async function readFeed(link: string): Promise<FeedResult> {
  await requireUser();
  if (!(await isIngestionAvailable())) return { ok: false, message: INGESTION_UNAVAILABLE_MESSAGE };
  return feedFromLink(link);
}

/** One episode's published transcript. Nothing is stored: the text goes back to the screen and is added like a file. */
export async function readTranscript(link: string, title: string, show: string): Promise<LinkText> {
  await requireUser();
  if (!(await isIngestionAvailable())) return { ok: false, message: INGESTION_UNAVAILABLE_MESSAGE };
  return transcriptFromLink(link, title, show);
}
