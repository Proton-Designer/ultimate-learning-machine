"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { makePart, type PodcastResult } from "@/lib/self-mastery/podcast/make";
import { removePart } from "@/lib/self-mastery/podcast/store";
import { LESSONS_PER_PART, OTHER, WHOLE_BOOK } from "@/lib/self-mastery/podcast/topics";

/** A book's podcast. WHO comes from the session first; no person id is taken. A part is made only from here, only on the person's own button press. */

const Id = z.string().uuid();
const Topic = z.union([Id, z.literal(WHOLE_BOOK), z.literal(OTHER)]);
const Listed = z.array(Id).min(1).max(LESSONS_PER_PART);
const refresh = () => revalidatePath("/library/[bookId]/podcast", "page");

export async function makePodcastPart(bookId: string, topicKey: string, lessonIds: string[]): Promise<PodcastResult> {
  const { supabase, userId } = await requireUser();
  const book = Id.safeParse(bookId);
  const topic = Topic.safeParse(topicKey);
  const listed = Listed.safeParse(lessonIds);
  if (!book.success || !topic.success || !listed.success) return { status: "blocked", blocker: "no_topic" };
  const result = await makePart(supabase, userId, book.data, topic.data, listed.data);
  if (result.status === "made") refresh();
  return result;
}

export async function removePodcastPart(lessonId: string): Promise<{ ok: boolean }> {
  const { supabase, userId } = await requireUser();
  const id = Id.safeParse(lessonId);
  if (!id.success) return { ok: false };
  try {
    await removePart(supabase, userId, id.data);
  } catch {
    return { ok: false };
  }
  refresh();
  return { ok: true };
}
