import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

type TypedClient = SupabaseClient<Database>;

/** One right answer and three others. Fewer than two others: no choice worth tapping, so none is offered. */
export const OTHERS = 3;
export const MIN_OTHERS = 2;
/** Longest answer offered as a choice: longer ones don't fit a tap button. */
export const CHOICE_MAX = 280;
const LOOK_AT = 200;

const key = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** The right answer among others in random order, or null when there are too few. No text twice; never an answer equal to the right one. */
export function mixChoices(right: string, others: readonly string[], random: () => number = Math.random): string[] | null {
  if (!right.trim() || right.length > CHOICE_MAX) return null;
  const seen = new Set([key(right)]);
  const pool: string[] = [];
  for (const o of others) {
    if (!o.trim() || o.length > CHOICE_MAX || seen.has(key(o))) continue;
    seen.add(key(o));
    pool.push(o);
  }
  const shuffle = (list: string[]) => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j]!, list[i]!];
    }
    return list;
  };
  const picked = shuffle(pool).slice(0, OTHERS);
  return picked.length < MIN_OTHERS ? null : shuffle([right, ...picked]);
}

/** Same words: how a tapped choice is compared with the card's answer. */
export function sameAnswer(a: string, b: string): boolean {
  return key(a) === key(b);
}

/**
 * Choices for one of the person's own due cards: its answer among answers of other lessons' cards of the same kind, all of books that are not deleted. Which one is right is not said; the
 * screen learns it from revealCardAnswer after the tap. `notFrom`: cards whose answers must not be given away (the other questions of the same feed).
 * Own rows only. A failed read throws.
 */
export async function loadChoices(client: TypedClient, userId: string, cardId: string, notFrom: readonly string[] = []): Promise<string[] | null> {
  const card = await client.from("cards").select("answer, lesson_id, prompt_type, books!inner(deleted_at)").eq("user_id", userId).is("books.deleted_at", null).eq("id", cardId).is("suspended_at", null).maybeSingle();
  if (card.error) throw card.error;
  if (!card.data) return null;
  const others = await client.from("cards").select("id, answer, books!inner(deleted_at)").eq("user_id", userId).is("books.deleted_at", null).eq("prompt_type", card.data.prompt_type).neq("lesson_id", card.data.lesson_id).is("suspended_at", null).order("id").limit(LOOK_AT);
  if (others.error) throw others.error;
  const skip = new Set(notFrom);
  return mixChoices(card.data.answer, (others.data ?? []).filter((o) => !skip.has(o.id)).map((o) => o.answer));
}
