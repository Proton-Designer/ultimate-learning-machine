import type { createClient } from "@/lib/supabase/server";
import { fetchQueueEntries, hydrateQueueCards } from "@/lib/self-mastery/session/build-session";
import { coreFirst, type Tier } from "@/lib/self-mastery/ranking/rules";
import { NO_RANKINGS, type AllRankings } from "@/lib/self-mastery/ranking/store";
import { foundationsFirst } from "@/lib/self-mastery/foundations/rules";
import type { Needs } from "@/lib/self-mastery/foundations/store";
import { TRAINING_MARK } from "@/lib/self-mastery/training/shape";
import { pickIdeas } from "./pick";
import { loadSeen } from "./seen-store";
import { loadExamplesOfIdeas } from "@/lib/self-mastery/ingestion/idea-example-store";
import { exampleForShort, quoteForShort, shortIdea } from "./short";

type TypedClient = Awaited<ReturnType<typeof createClient>>;

/** One idea from one of the person's own lessons: what it is, why it works, what to do with it. No AI is involved: this is stored text. */
export interface FeedLesson {
  kind: "lesson";
  id: string;
  title: string;
  /** The idea itself (the lesson's core claim), shown first on a card of the swipe feed. */
  idea?: string;
  why: string | null;
  action: string | null;
  bookTitle: string;
  bookId?: string;
  /** `idea`, `why` or `action` is cut at a sentence so the card reads in about a minute; the book's page has the whole idea. */
  shortened?: boolean;
  /** The book's own words, only on a card of the swipe feed that is short without them (see quoteForShort). */
  quote?: string;
  /** The AI's example of the idea, only on a card of the swipe feed still short with its quote (see exampleForShort). Never the book's words. */
  example?: string;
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
/** 12: with a question every 3rd card, 24 lessons leave room for 12 questions (tester feedback, December 2026: more quick quizzes). */
export const FEED_MAX_QUIZZES = 12;
/** At most this many core ideas are asked for by name (they travel in the address of the request). */
export const CORE_ASKED = 100;
/** Every Nth card is a quiz (the 3rd, 6th, ...) while both kinds are left. Was every 4th; testers asked for more quick quizzes (December 2026). */
export const QUIZ_EVERY = 3;

/**
 * Puts the quiz cards among the lessons: lesson, lesson, quiz, ... When the lessons run out the rest of the quiz cards follow; when the quiz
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
  book_id?: string;
  title: string;
  core_claim?: string | null;
  mechanism: string | null;
  action_template: string | null;
  provenance_quote?: string;
  books: { title: string } | { title: string }[] | null;
}

/** The person's own lessons that are selected (rank is set), active and not hidden by the person ("Not useful"), in books that are ready and not hidden. The training track, which has its own session, is not a book here. */
const ownIdeas = (client: TypedClient, userId: string, columns: string) =>
  client
    .from("lessons")
    .select(columns)
    .eq("user_id", userId)
    .eq("status", "active")
    .is("hidden_at", null)
    .not("rank", "is", null)
    .is("books.deleted_at", null)
    .eq("books.status", "ready")
    .or(`reader_source_url.is.null,reader_source_url.neq."${TRAINING_MARK}"`, { referencedTable: "books" });

const LESSON_COLUMNS = "id, book_id, title, mechanism, action_template, books!inner(title, deleted_at, status)";
/** The swipe feed also reads the idea and the quote; the offline download, which shares the columns above, stays as it was. */
const SWIPE_COLUMNS = `${LESSON_COLUMNS}, provenance_quote, core_claim`;

function toFeedLesson(row: LessonRow): FeedLesson {
  const book = Array.isArray(row.books) ? row.books[0] : row.books;
  return { kind: "lesson", id: row.id, title: row.title, why: row.mechanism, action: row.action_template, bookTitle: book?.title ?? "", bookId: row.book_id };
}

/**
 * The person's own lessons that are selected (rank is set) and active, in books that are ready and not hidden. A ranked lesson that is not active (one that ended
 * with no card stays "archived") is not shown by the book's page either. The database's row rules already limit every row to the
 * signed-in person; `user_id` is asked for as well so a mistake in a row rule could never show someone else's lesson here.
 */
export async function fetchFeedLessons(client: TypedClient, userId: string, rankings: AllRankings = NO_RANKINGS, needs: Needs = new Map()): Promise<FeedLesson[]> {
  const select = () => ownIdeas(client, userId, LESSON_COLUMNS);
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
  return foundationsFirst(ordered, (r) => r.id, needs).slice(0, FEED_MAX_LESSONS).map(toFeedLesson);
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

const PAGE = 1000;
/** At most this many ideas (and answered cards) are looked through. */
const LOOKED_AT = 10_000;

async function allRows<T>(read: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < LOOKED_AT; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1);
    if (error) throw error;
    const got = (data ?? []) as T[];
    out.push(...got);
    if (got.length < PAGE) break;
  }
  return out;
}

/** The ideas of one visit of the swipe feed (see pickIdeas): chosen from all of the person's ideas, then read, and cut to about a minute's reading. */
export async function fetchSwipeLessons(client: TypedClient, userId: string, rankings: AllRankings = NO_RANKINGS, needs: Needs = new Map(), random: () => number = Math.random): Promise<FeedLesson[]> {
  const [swipes, ideas, answers] = await Promise.all([
    loadSeen(client, userId),
    allRows<{ id: string }>((from, to) => ownIdeas(client, userId, "id, books!inner(deleted_at, status)").order("rank", { ascending: true }).order("id", { ascending: true }).range(from, to)),
    allRows<{ last_review_at: string; cards: { lesson_id: string } | { lesson_id: string }[] | null }>((from, to) =>
      client.from("card_states").select("last_review_at, cards!inner(lesson_id)").eq("user_id", userId).not("last_review_at", "is", null).order("id", { ascending: true }).range(from, to),
    ),
  ]);
  const answered = new Map<string, string>();
  for (const row of answers) {
    const lesson = (Array.isArray(row.cards) ? row.cards[0] : row.cards)?.lesson_id;
    const before = lesson ? answered.get(lesson) : undefined;
    if (lesson && (!before || Date.parse(row.last_review_at) > Date.parse(before))) answered.set(lesson, row.last_review_at);
  }
  // seen: a card of it answered, or moved on from in the feed, whichever is later
  const seenAt = (id: string) => {
    const times = [answered.get(id), swipes.seen.get(id)].filter((t): t is string => t !== undefined);
    return times.length === 0 ? null : times.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
  };
  const ids = pickIdeas(ideas.map((i) => ({ id: i.id, tier: feedPlace(rankings.tiers.get(i.id)), seenAt: seenAt(i.id) })), needs, FEED_MAX_LESSONS, swipes.available ? () => 0 : random);
  if (ids.length === 0) return [];
  // the examples are an extra, read apart: when they can't be read the cards are shown without them
  const [{ data, error }, examples] = await Promise.all([ownIdeas(client, userId, SWIPE_COLUMNS).in("id", ids), loadExamplesOfIdeas(client as never, userId, ids)]);
  if (error) throw error;
  const rows = new Map(((data ?? []) as unknown as LessonRow[]).map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const row = rows.get(id);
    if (!row) return [];
    const lesson: FeedLesson = { ...toFeedLesson(row), ...(row.core_claim ? { idea: row.core_claim } : {}) };
    const { shortened, ...cut } = shortIdea(lesson);
    if (shortened) return [{ ...lesson, ...cut, shortened }];
    const quote = quoteForShort(lesson, row.provenance_quote);
    const example = exampleForShort(lesson, quote, examples.get(id));
    return [{ ...lesson, ...(quote === null ? {} : { quote }), ...(example === null ? {} : { example }) }];
  });
}

export async function buildFeed(client: TypedClient, userId: string, rankings: AllRankings = NO_RANKINGS, needs: Needs = new Map()): Promise<FeedItem[]> {
  const [lessons, quizzes] = await Promise.all([fetchSwipeLessons(client, userId, rankings, needs), fetchFeedQuizzes(client)]);
  return interleaveFeed(lessons, quizzes);
}
