"use server";

import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { askTwoAuthors, type AskResult } from "@/lib/self-mastery/two-authors/ask";
import { asAsked, MAX_PROBLEM_CHARS } from "@/lib/self-mastery/two-authors/rules";

/** "How would both authors handle this?". WHO comes from the session first; no person id is taken. An AI request is made only from here, on a press. */

const Id = z.string().uuid();
// a bound on what is looked at at all (line ends may take two characters before they are made one)
const RAW_MAX = MAX_PROBLEM_CHARS * 4;

export type AskBothResult = AskResult | { status: "empty" | "too_long" | "same_book" };

export async function askBothAuthors(bookA: string, bookB: string, problem: string): Promise<AskBothResult> {
  const { supabase, userId } = await requireUser();
  const a = Id.safeParse(bookA);
  const b = Id.safeParse(bookB);
  if (!a.success || !b.success) return { status: "blocked", blocker: "no_book" };
  if (a.data === b.data) return { status: "same_book" };
  if (typeof problem !== "string") return { status: "empty" };
  if (problem.length > RAW_MAX) return { status: "too_long" };
  const asked = asAsked(problem);
  if (!asked) return { status: "empty" };
  // refused, never cut
  if (asked.length > MAX_PROBLEM_CHARS) return { status: "too_long" };
  return askTwoAuthors(supabase, userId, a.data, b.data, asked);
}
