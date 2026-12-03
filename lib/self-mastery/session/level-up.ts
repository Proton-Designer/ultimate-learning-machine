// Questions that level up: a lesson's scenario question (its "application" card) is INTRODUCED only after the lesson's recall and why
// questions went well. This only decides which never-reviewed cards a session may start; scheduling stays with FSRS (no second rating
// system), and a scenario card the person has already started keeps its own schedule.
//
// "Went well" = every recall and why card of the lesson that is not paused was last rated Good or Easy. A lesson with no such card has
// nothing to wait for.
import type { createClient } from "@/lib/supabase/server";

type TypedClient = Awaited<ReturnType<typeof createClient>>;

export const SCENARIO_TYPE = "application" as const;
export const FIRST_STEP_TYPES = ["free_recall", "cloze", "why"] as const;
/** FSRS rating "Good". 1 = Again and 2 = Hard do not count as having gone well. */
export const PASSED_RATING = 3;
/** The most rows one database answer holds, and so also the most cards asked of the queue at once. */
export const PAGE_ROWS = 1000;

interface CardRow {
  card_id: string;
  cards: { lesson_id: string };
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

/** The ids of the person's never-reviewed scenario cards that must still wait. Cards of hidden books and paused cards are not listed (no session serves them anyway). */
export async function fetchHeldScenarioCardIds(client: TypedClient, userId: string): Promise<Set<string>> {
  const scenarios = await allPages((from, to) =>
    client
      .from("card_states")
      .select("card_id, cards!inner(lesson_id, prompt_type, suspended_at), books!inner(deleted_at)")
      .eq("user_id", userId)
      .eq("state", "new")
      .eq("cards.prompt_type", SCENARIO_TYPE)
      .is("cards.suspended_at", null)
      .is("books.deleted_at", null)
      .order("card_id", { ascending: true })
      .range(from, to)
  );
  if (scenarios.length === 0) return new Set();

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
  const waitingLessons = new Set(notPassed.map((r) => r.cards.lesson_id));
  return new Set(scenarios.filter((r) => waitingLessons.has(r.cards.lesson_id)).map((r) => r.card_id));
}
