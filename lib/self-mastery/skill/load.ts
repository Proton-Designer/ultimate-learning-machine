import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { lessonProgress, looksRecalled, type AnsweredState, type CardFacts, type LessonProgress, type ReviewRow } from "./steps";

type TypedClient = SupabaseClient<Database>;

/**
 * The saved facts behind the skill tree, for the signed-in person's own lessons. Reading only, no AI call, and a fixed number of reads however many lessons
 * there are (pages of 1000, and the reviews of the cards that look recalled, 100 cards at a time):
 *   cards            id, lesson, kind
 *   card_states      of answered cards: state, last rating and what the memory estimate needs
 *   reviews          only of recall cards that are graduated and were last answered well: rating, state before, when
 *   lesson_promotions with a lesson_verdicts "adopted" ("I do this now")
 *   lessons          which active lessons have no action to try
 * Every read asks for the person's own rows (the database's row rules hold the same).
 */
export const PAGE_ROWS = 1000;
export const REVIEW_CARDS_PER_READ = 100;

async function allPages<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_ROWS) {
    const { data, error } = await page(from, from + PAGE_ROWS - 1);
    if (error) throw error;
    const got = (data ?? []) as T[];
    rows.push(...got);
    if (got.length < PAGE_ROWS) return rows;
  }
}

interface CardRow {
  id: string;
  lesson_id: string;
  prompt_type: string;
}
interface StateRow {
  card_id: string;
  state: AnsweredState["state"];
  stability: number | null;
  difficulty: number | null;
  due_at: string | null;
  reps: number;
  lapses: number;
  last_review_at: string | null;
  learning_steps: number;
  last_rating: number | null;
}

const toState = (r: StateRow): AnsweredState => ({
  state: r.state,
  stability: r.stability,
  difficulty: r.difficulty,
  dueAt: r.due_at,
  reps: r.reps,
  lapses: r.lapses,
  lastReviewAt: r.last_review_at,
  learningSteps: r.learning_steps,
  lastRating: r.last_rating,
});

/** The progress of each of these lessons. A failed read throws: the caller says it failed, never "nothing yet". */
export async function loadProgress(client: TypedClient, userId: string, lessonIds: readonly string[], now: Date): Promise<Map<string, LessonProgress>> {
  const wanted = new Set(lessonIds);
  const out = new Map<string, LessonProgress>();
  if (wanted.size === 0) return out;

  const [cards, states, adopted, withoutAction] = await Promise.all([
    allPages<CardRow>((from, to) => client.from("cards").select("id, lesson_id, prompt_type").eq("user_id", userId).order("id", { ascending: true }).range(from, to)),
    allPages<StateRow>((from, to) =>
      client
        .from("card_states")
        .select("card_id, state, stability, difficulty, due_at, reps, lapses, last_review_at, learning_steps, last_rating")
        .eq("user_id", userId)
        .neq("state", "new")
        .order("card_id", { ascending: true })
        .range(from, to),
    ),
    allPages<{ lesson_id: string }>((from, to) =>
      client.from("lesson_promotions").select("lesson_id, lesson_verdicts!inner(verdict)").eq("user_id", userId).eq("lesson_verdicts.verdict", "adopted").order("id", { ascending: true }).range(from, to),
    ),
    allPages<{ id: string }>((from, to) => client.from("lessons").select("id").eq("user_id", userId).eq("status", "active").or("action_template.is.null,action_template.eq.").order("id", { ascending: true }).range(from, to)),
  ]);

  const stateOf = new Map(states.map((s) => [s.card_id, toState(s)]));
  const mine = cards.filter((c) => wanted.has(c.lesson_id));
  const toCheck = mine.filter((c) => looksRecalled({ type: c.prompt_type, state: stateOf.get(c.id) ?? null })).map((c) => c.id);
  const reviews = new Map<string, ReviewRow[]>();
  for (let i = 0; i < toCheck.length; i += REVIEW_CARDS_PER_READ) {
    const ids = toCheck.slice(i, i + REVIEW_CARDS_PER_READ);
    const rows = await allPages<{ card_id: string; rating: number; state_before: string | null; reviewed_at: string }>((from, to) =>
      client.from("reviews").select("card_id, rating, state_before, reviewed_at").eq("user_id", userId).in("card_id", ids).order("reviewed_at", { ascending: false }).order("id", { ascending: true }).range(from, to),
    );
    for (const r of rows) {
      const list = reviews.get(r.card_id) ?? [];
      list.push({ rating: r.rating, stateBefore: r.state_before, at: Date.parse(r.reviewed_at) });
      reviews.set(r.card_id, list);
    }
  }

  const byLesson = new Map<string, CardFacts[]>();
  for (const c of mine) {
    const list = byLesson.get(c.lesson_id) ?? [];
    list.push({ type: c.prompt_type, state: stateOf.get(c.id) ?? null, reviews: reviews.get(c.id) ?? [] });
    byLesson.set(c.lesson_id, list);
  }
  const applied = new Set(adopted.map((r) => r.lesson_id));
  const noAction = new Set(withoutAction.map((r) => r.id));
  for (const id of wanted) out.set(id, lessonProgress(byLesson.get(id) ?? [], { applied: applied.has(id), canTry: !noAction.has(id) }, now));
  return out;
}
