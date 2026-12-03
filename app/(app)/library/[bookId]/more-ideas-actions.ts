"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { addIdea, type AddResult } from "@/lib/self-mastery/more-ideas/add";

/** "Add this idea". WHO comes from the session; no person id is taken. Something is written only from here, on the person's own button press. */
export async function addMoreIdea(lessonId: string): Promise<AddResult> {
  const { supabase, userId } = await requireUser();
  const id = z.string().uuid().safeParse(lessonId);
  if (!id.success) return { status: "gone" };
  const result = await addIdea(supabase, userId, id.data);
  if (result.status === "added" || result.status === "rejected") revalidatePath("/library/[bookId]", "page");
  return result;
}
