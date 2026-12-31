// Questions that level up: recall the idea, then explain why it works, then the scenario (its "application" card). A lesson's why question is
// INTRODUCED only after its recall questions went well, and its scenario question only after its recall and why questions went well. This only decides
// which never-reviewed cards a session may start; scheduling stays with FSRS (no second rating system), and a card the person has already started keeps
// its own schedule.
//
// "Went well" = every card of those kinds in the lesson that is not paused was last rated Good or Easy. A lesson with no such card has nothing to wait for.
import type { createClient } from "@/lib/supabase/server";

type TypedClient = Awaited<ReturnType<typeof createClient>>;

export const SCENARIO_TYPE = "application" as const;
export const WHY_TYPE = "why" as const;
export const FIRST_STEP_TYPES = ["free_recall", "cloze", WHY_TYPE] as const;
/** FSRS rating "Good". 1 = Again and 2 = Hard do not count as having gone well. */
export const PASSED_RATING = 3;
/** The most rows one database answer holds, and so also the most cards asked of the queue at once. */
export const PAGE_ROWS = 1000;

interface CardRow {
  card_id: string;
  cards: { lesson_id: string; prompt_type: string };
}

async function allPages(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<CardRow[]> {
  const rows: CardRow[] = [];
  for (let from = 0; ; from += PAGE_ROWS) {
    const { data, error } = await page(from, from + PAGE_ROWS - 1);
    if (error) throw error;
    const got = (data ?? []) as CardRow[];
    rows.push(...got);
    if (got.length < PAGE_ROWS) return rows;
  }
}

/** The ids of the person's never-reviewed why and scenario cards that must still wait. Cards of hidden books and paused cards are not listed (no session serves them anyway). */
export async function fetchHeldCardIds(client: TypedClient, userId: string, without: readonly string[] = []): Promise<Set<string>> {
  const candidates = await allPages((from, to) => {
    let query = client
      .from("card_states")
      .select("card_id, cards!inner(lesson_id, prompt_type, suspended_at), books!inner(deleted_at)")
      .eq("user_id", userId)
      .eq("state", "new")
      .in("cards.prompt_type", [WHY_TYPE, SCENARIO_TYPE])
      .is("cards.suspended_at", null)
      .is("books.deleted_at", null);
    if (without.length > 0) query = query.not("book_id", "in", `(${without.join(",")})`);
    return query.order("card_id", { ascending: true }).range(from, to);
  });
  if (candidates.length === 0) return new Set();

  const notPassed = await allPages((from, to) =>
    client
      .from("card_states")
      .select("card_id, cards!inner(lesson_id, prompt_type, suspended_at)")
      .eq("user_id", userId)
      .or(`last_rating.is.null,last_rating.lt.${PASSED_RATING}`)
      .in("cards.prompt_type", [...FIRST_STEP_TYPES])
      .is("cards.suspended_at", null)
      .order("card_id", { ascending: true })
      .range(from, to)
  );
  // a why question waits for the lesson's recall questions, a scenario question for the recall and the why questions
  const recallWaiting = new Set(notPassed.filter((r) => r.cards.prompt_type !== WHY_TYPE).map((r) => r.cards.lesson_id));
  const stepsWaiting = new Set(notPassed.map((r) => r.cards.lesson_id));
  return new Set(candidates.filter((r) => (r.cards.prompt_type === WHY_TYPE ? recallWaiting : stepsWaiting).has(r.cards.lesson_id)).map((r) => r.card_id));
}
