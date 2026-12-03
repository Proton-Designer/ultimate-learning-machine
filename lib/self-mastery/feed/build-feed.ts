import type { createClient } from "@/lib/supabase/server";
import { fetchQueueEntries, hydrateQueueCards } from "@/lib/self-mastery/session/build-session";
import { coreFirst, type Tier } from "@/lib/self-mastery/ranking/rules";
import { NO_RANKINGS, type AllRankings } from "@/lib/self-mastery/ranking/store";
import { foundationsFirst } from "@/lib/self-mastery/foundations/rules";
import type { Needs } from "@/lib/self-mastery/foundations/store";

type TypedClient = Awaited<ReturnType<typeof createClient>>;

/** One idea from one of the person's own lessons: what it is, why it works, what to do with it. No AI is involved: this is stored text. */
export interface FeedLesson {
  kind: "lesson";
  id: string;
  title: string;
  why: string | null;
  action: string | null;
  bookTitle: string;
}

/** A question from a card that is due now. It carries the prompt only, never the answer (the answer is fetched after the person has tried: revealCardAnswer). */
export interface FeedQuiz {
  kind: "quiz";
  cardId: string;
  lessonId: string;
  prompt: string;
}

export type FeedItem = FeedLesson | FeedQuiz;

/** At most this many lessons and quiz cards are loaded: the feed is for a few minutes of dead time, not the whole library. */
export const FEED_MAX_LESSONS = 24;
export const FEED_MAX_QUIZZES = 8;
/** At most this many core ideas are asked for by name (they travel in the address of the request). */
export const CORE_ASKED = 100;
/** Every Nth card is a quiz (the 4th, 8th, ...) while both kinds are left. */
export const QUIZ_EVERY = 4;

/**
 * Puts the quiz cards among the lessons: lessons, lessons, lessons, quiz, ... When the lessons run out the rest of the quiz cards follow; when the quiz
 * cards run out the rest of the lessons follow. Pure (no database), so the order is easy to test.
 */
export function interleaveFeed(lessons: FeedLesson[], quizzes: FeedQuiz[], every = QUIZ_EVERY): FeedItem[] {
  const out: FeedItem[] = [];
  let l = 0;
  let q = 0;
  while (l < lessons.length || q < quizzes.length) {
    const quizTurn = out.length % every === every - 1;
    if (quizTurn && q < quizzes.length) out.push(quizzes[q++]);
    else if (l < lessons.length) out.push(lessons[l++]);
    else out.push(quizzes[q++]);
  }
  return out;
}

interface LessonRow {
  id: string;
  title: string;
  mechanism: string | null;
  action_template: string | null;
  books: { title: string } | { title: string }[] | null;
}

/**
 * The person's own lessons that are selected (rank is set) and active, in books that are ready and not hidden. A ranked lesson that is not active (one that ended
 * with no card stays "archived") is not shown by the book's page either. The database's row rules already limit every row to the
 * signed-in person; `user_id` is asked for as well so a mistake in a row rule could never show someone else's lesson here.
 */
export async function fetchFeedLessons(client: TypedClient, userId: string, rankings: AllRankings = NO_RANKINGS, needs: Needs = new Map()): Promise<FeedLesson[]> {
  const select = () =>
    client
      .from("lessons")
      .select("id, title, mechanism, action_template, books!inner(title, deleted_at, status)")
      .eq("user_id", userId)
      .eq("status", "active")
      .not("rank", "is", null)
      .is("books.deleted_at", null)
      .eq("books.status", "ready");
  const read = async (query: ReturnType<typeof select>) => {
    const { data, error } = await query.order("rank", { ascending: true }).limit(FEED_MAX_LESSONS);
    if (error) throw error;
    return (data ?? []) as unknown as LessonRow[];
  };
  // core ideas first (card F16): they are asked for by name, so one far down its book's list is not left out
  const core = [...rankings.tiers].filter(([, tier]) => tier === "core").map(([id]) => id).slice(0, CORE_ASKED);
  const rows = core.length > 0 ? await read(select().in("id", core)) : [];
  if (rows.length < FEED_MAX_LESSONS) {
    const have = new Set(rows.map((r) => r.id));
    rows.push(...(await read(select())).filter((r) => !have.has(r.id)));
  }
  const ordered = rankings.tiers.size > 0 ? coreFirst(rows, (r) => feedPlace(rankings.tiers.get(r.id))) : rows;
  // foundations before the ideas that build on them (card F20), among the ideas read here; before the cut, so an idea brought forward stays
  return foundationsFirst(ordered, (r) => r.id, needs).slice(0, FEED_MAX_LESSONS).map((row) => {
    const book = Array.isArray(row.books) ? row.books[0] : row.books;
    return { kind: "lesson", id: row.id, title: row.title, why: row.mechanism, action: row.action_template, bookTitle: book?.title ?? "" };
  });
}

/** In the feed a lesson with no group goes with the useful ones: after core, before nice to know. */
const feedPlace = (tier: Tier | undefined): Tier => tier ?? "useful";

/**
 * Cards that are due now (never new ones): the same queue the Review screen uses (get_session_queue), which already leaves out hidden books and paused cards.
 * The queue calls its first card "warm_up": that is the strongest of the cards that are due (an easy one to start with), so it is a due card too and is kept.
 * Prompts only.
 */
export async function fetchFeedQuizzes(client: TypedClient): Promise<FeedQuiz[]> {
  const entries = await fetchQueueEntries(client, { limitDue: FEED_MAX_QUIZZES, limitNew: 0 });
  const due = entries.filter((e) => e.reason === "due" || e.reason === "warm_up").slice(0, FEED_MAX_QUIZZES);
  const cards = await hydrateQueueCards(client, due);
  return cards.map((c) => ({ kind: "quiz", cardId: c.id, lessonId: c.lessonId, prompt: c.prompt }));
}

export async function buildFeed(client: TypedClient, userId: string, rankings: AllRankings = NO_RANKINGS, needs: Needs = new Map()): Promise<FeedItem[]> {
  const [lessons, quizzes] = await Promise.all([fetchFeedLessons(client, userId, rankings, needs), fetchFeedQuizzes(client)]);
  return interleaveFeed(lessons, quizzes);
}
