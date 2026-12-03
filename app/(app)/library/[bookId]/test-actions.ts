"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ANSWER_MAX_CHARS, textInput } from "@/lib/self-mastery/action-input";
import { saveTestAnswer } from "@/lib/self-mastery/book-test/answer";
import { requireUser } from "@/lib/supabase/auth";

/** A book's final test. WHO comes from the session first; no person id is taken, and the browser never says whether the test was passed. */

const Id = z.string().uuid();
const Rating = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
const Sure = z.enum(["sure", "think_so", "guessing"]).nullable();
const MAX_ELAPSED_MS = 3_600_000;

const refresh = () => {
  revalidatePath("/library");
  revalidatePath("/library/[bookId]", "page");
  revalidatePath("/library/[bookId]/test", "page");
  revalidatePath("/review");
};

export type StartResult = { status: "started" } | { status: "wait" | "not_ready" | "mastered" | "gone" | "failed" };

export async function startBookTest(bookId: string): Promise<StartResult> {
  const { supabase } = await requireUser();
  const id = Id.safeParse(bookId);
  if (!id.success) return { status: "gone" };
  const { error } = await supabase.rpc("start_book_test", { p_book_id: id.data });
  if (error) {
    if (/start_book_test: wait/.test(error.message)) return { status: "wait" };
    if (/start_book_test: not ready/.test(error.message)) return { status: "not_ready" };
    if (/start_book_test: already mastered/.test(error.message)) return { status: "mastered" };
    if (/start_book_test: book not available/.test(error.message)) return { status: "gone" };
    console.error("startBookTest failed", error.code);
    return { status: "failed" };
  }
  refresh();
  return { status: "started" };
}

export type AnswerResult = { status: "saved"; finished: boolean } | { status: "gone" | "failed" };

/** `confidence` is what the person said before seeing the answer; a screen opened before this was asked sends none. */
export async function answerBookTest(testId: string, cardId: string, rating: number, answeredText: string, elapsedMs: number, confidence: string | null = null): Promise<AnswerResult> {
  const { supabase, userId } = await requireUser();
  const test = Id.safeParse(testId);
  const card = Id.safeParse(cardId);
  const grade = Rating.safeParse(rating);
  const sure = Sure.safeParse(confidence);
  if (!test.success || !card.success || !grade.success || !sure.success) return { status: "gone" };
  const elapsed = Number.isFinite(elapsedMs) ? Math.min(Math.max(Math.round(elapsedMs), 0), MAX_ELAPSED_MS) : 0;
  try {
    const saved = await saveTestAnswer(supabase, userId, { testId: test.data, cardId: card.data, rating: grade.data, answeredText: textInput(answeredText, ANSWER_MAX_CHARS), elapsedMs: elapsed, confidence: sure.data });
    // only the last answer changes what the other pages say; refreshing earlier would reload the running test under the person
    if (saved.finished) refresh();
    return { status: "saved", finished: saved.finished };
  } catch (err) {
    const message = (err as { message?: string }).message ?? "";
    if (/answer_book_test: (test not found|not a question of this test|book not available)|book for card .* has been deleted/.test(message)) return { status: "gone" };
    console.error("answerBookTest failed", (err as { code?: string }).code ?? (err as Error).name);
    return { status: "failed" };
  }
}
