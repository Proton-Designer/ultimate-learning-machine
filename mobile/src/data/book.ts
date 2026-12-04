import { loadBookTestState, type BookTestState } from "@/lib/self-mastery/book-test/store";
import { foundationsFirst } from "@/lib/self-mastery/foundations/rules";
import { loadBookFoundations } from "@/lib/self-mastery/foundations/store";
import { cleanGoal } from "@/lib/self-mastery/goals/rule";
import { listGoals, setGoal } from "@/lib/self-mastery/goals/store";
import { loadIdeaExamples } from "@/lib/self-mastery/ingestion/idea-example-store";
import { looksStalled } from "@/lib/self-mastery/ingestion-stage";
import { averageRetrievability } from "@/lib/self-mastery/memory-strength";
import { isEmptyAbout } from "@/lib/self-mastery/own-context/fields";
import { loadAbout, loadExamples } from "@/lib/self-mastery/own-context/store";
import { coreFirst, type Tier } from "@/lib/self-mastery/ranking/rules";
import { loadBookRanking, type IdeaRank } from "@/lib/self-mastery/ranking/store";
import { placeInTranscript } from "@/lib/self-mastery/sources/timestamps";
import {
  canOpenInReader,
  safeOriginalUrl,
  toReadProgress,
  type BookDetail,
  type BookDetailLesson,
  type BookStatus,
  type EvidenceStrength,
  type IngestStage,
  type LessonCardState,
  type ReaderStatus,
} from "@/lib/self-mastery/types";

import { STATE_COLUMNS, toStrength, type StateRow } from "./card-state";
import { allRows, rowsOfIds, type Client } from "./client";
import { safeTimezone } from "@/lib/promotions/check-in";
import { getActivePromotionsByBookCore } from "@/lib/promotions/read-core";
import type { PromotionOfLesson } from "@/lib/promotions/types";

// The web's book page (lib/self-mastery/get-book-detail.ts and components/self-mastery/book-detail-view.tsx), read with the person's own session.

export { cleanGoal, GOAL_MAX } from "@/lib/self-mastery/goals/rule";
export { formatDay, formatWhen } from "@/lib/self-mastery/book-test/dates";
export { MIN_IDEAS, WAIT_HOURS } from "@/lib/self-mastery/book-test/rules";
export { readingTime } from "@/lib/self-mastery/reading-time";
export { TIER_WORDS } from "@/lib/self-mastery/ranking/rules";
export type { BookDetail, BookDetailLesson, BookTestState, IdeaRank };

interface BookRow {
  id: string;
  title: string;
  author: string | null;
  status: BookStatus;
  stage: IngestStage;
  progress_pct: number;
  error_message: string | null;
  created_at: string;
  ready_at: string | null;
  ingestion_mode: string;
  reader_status: ReaderStatus;
  reader_word_count: number | null;
  reader_source_url: string | null;
  file_path: string | null;
  reader_source: string | null;
}

interface LessonRow {
  id: string;
  title: string;
  core_claim: string | null;
  mechanism: string | null;
  action_template: string | null;
  evidence_strength: EvidenceStrength | null;
  provenance_quote: string;
  page_ref: number | null;
  source_chunk_id: string | null;
  section_id: string | null;
}

interface CardRow {
  id: string;
  lesson_id: string;
  prompt_type: "free_recall" | "application" | "cloze" | "why";
  suspended_at: string | null;
}

/** The structure step's "nothing found" name: never shown as a chapter. */
const NO_REAL_STRUCTURE = "Full Book";

/** The person's own book with its lessons; null when it isn't theirs or doesn't exist. A failed read throws. */
export async function loadBookDetail(client: Client, userId: string, bookId: string, now: Date = new Date()): Promise<BookDetail | null> {
  const found = await client
    .from("books")
    .select("id, title, author, status, stage, progress_pct, error_message, created_at, ready_at, ingestion_mode, reader_status, reader_word_count, reader_source_url, file_path, reader_source")
    .eq("id", bookId)
    .eq("user_id", userId)
    .maybeSingle()
    .returns<BookRow | null>();
  if (found.error) throw found.error;
  const book = found.data;
  if (!book) return null;

  let jobUpdatedAt: Date | null = null;
  if (book.status !== "ready" && book.status !== "failed") {
    const job = await client.from("ingestion_jobs").select("updated_at").eq("book_id", bookId).eq("user_id", userId).maybeSingle();
    if (job.error) throw job.error;
    jobUpdatedAt = job.data ? new Date(job.data.updated_at) : null;
  }
  const { data: position } = await client.from("reader_positions").select("word_index, client_updated_at").eq("user_id", userId).eq("book_id", bookId).maybeSingle();

  const lessons = await allRows<LessonRow>((from, to) =>
    client
      .from("lessons")
      .select("id, title, core_claim, mechanism, action_template, evidence_strength, provenance_quote, page_ref, source_chunk_id, section_id")
      .eq("book_id", bookId)
      .eq("user_id", userId)
      .eq("status", "active")
      .order("rank", { ascending: true, nullsFirst: false })
      .order("id")
      .range(from, to)
      .returns<LessonRow[]>(),
  );
  const sectionIds = [...new Set(lessons.map((l) => l.section_id).filter((id): id is string => id !== null))];
  const sections = await rowsOfIds<{ id: string; title: string | null }>(sectionIds, (group, from, to) => client.from("book_sections").select("id, title").in("id", group).order("id").range(from, to));
  const sectionTitle = new Map(sections.map((s) => [s.id, s.title]));

  const cards = await allRows<CardRow>((from, to) => client.from("cards").select("id, lesson_id, prompt_type, suspended_at").eq("book_id", bookId).eq("user_id", userId).order("id").range(from, to).returns<CardRow[]>());
  const states = await rowsOfIds<StateRow>(
    cards.map((c) => c.id),
    (group, from, to) => client.from("card_states").select(STATE_COLUMNS).eq("user_id", userId).in("card_id", group).order("card_id").range(from, to).returns<StateRow[]>(),
  );
  const stateOf = new Map(states.map((s) => [s.card_id, s]));

  // a transcript has no pages: the time is the place. Only a small label hangs on this read: if it fails, no times are shown
  const quoted = ["text", "paste", "url"].includes(book.reader_source ?? "") ? [...new Set(lessons.map((l) => l.source_chunk_id).filter((id): id is string => id !== null))] : [];
  const chunks = await rowsOfIds<{ id: string; text: string }>(quoted, (group, from, to) => client.from("source_chunks").select("id, text").eq("user_id", userId).in("id", group).order("id").range(from, to)).catch(() => []);
  const chunkText = new Map(chunks.map((c) => [c.id, c.text]));

  // an extra: it never fails the page
  const examples = await loadIdeaExamples(client, userId, bookId);

  const detail: BookDetailLesson[] = lessons.map((l) => {
    const mine = cards.filter((c) => c.lesson_id === l.id);
    const perCard: LessonCardState[] = mine.map((c) => {
      const row = stateOf.get(c.id);
      return { cardId: c.id, promptType: c.prompt_type, paused: c.suspended_at != null, state: row?.state ?? "new", stability: row?.stability ?? null, lastReviewAt: row?.last_review_at ?? null, learningSteps: row?.learning_steps ?? 0 };
    });
    const title = l.section_id ? sectionTitle.get(l.section_id) : null;
    return {
      id: l.id,
      title: l.title,
      coreClaim: l.core_claim,
      mechanism: l.mechanism,
      actionTemplate: l.action_template,
      ...(examples.has(l.id) ? { aiExample: examples.get(l.id)! } : {}),
      evidenceStrength: l.evidence_strength,
      provenanceQuote: l.provenance_quote,
      pageRef: l.page_ref,
      timePlace: l.page_ref === null && l.source_chunk_id ? placeInTranscript(chunkText.get(l.source_chunk_id) ?? "", l.provenance_quote) : null,
      sourceChunkId: l.source_chunk_id,
      sectionTitle: title && title !== NO_REAL_STRUCTURE ? title : null,
      memoryStrength: averageRetrievability(mine.map((c) => toStrength(stateOf.get(c.id))), now),
      cards: perCard,
    };
  });

  return {
    id: book.id,
    title: book.title,
    author: book.author,
    status: book.status,
    stage: book.stage,
    progressPct: book.progress_pct,
    errorMessage: book.error_message,
    createdAt: book.created_at,
    readyAt: book.ready_at,
    memoryStrength: averageRetrievability(cards.map((c) => toStrength(stateOf.get(c.id))), now),
    ingestionMode: book.ingestion_mode,
    readerStatus: book.reader_status,
    readerWordCount: book.reader_word_count,
    sourceUrl: safeOriginalUrl(book.reader_source_url),
    canRead: canOpenInReader({ readerStatus: book.reader_status, status: book.status, hasFile: book.file_path != null }),
    readProgress: toReadProgress(position ?? undefined, book.reader_word_count),
    lessons: detail,
    looksStalled: looksStalled(book.stage, jobUpdatedAt, now),
    // a connected AI app's progress is not shown on the phone (the connector is parked)
    agentWork: null,
  };
}

/** What hangs on a ready book besides its lessons. Each part fails on its own: "failed" is said on the screen, and is never shown as "nothing". */
export interface BookExtras {
  /** "From your world": null = not offered. */
  own: { hasProfile: boolean; examples: Map<string, string> } | null | "failed";
  finalTest: { state: BookTestState; timeZone: string } | "failed";
  /** Null = goals aren't set up on this server. */
  goal: { goal: string | null; known: string[] } | null | "failed";
  /** The person's AI ranking: null = none to show. */
  ranking: { byLesson: Map<string, IdeaRank> | null } | "failed";
  /** Which ideas build on which: null = none to show. */
  foundations: { needs: Map<string, string[]> | null } | "failed";
  /** What the person is trying, by lesson id ("Try this"). */
  trying: Record<string, PromotionOfLesson> | "failed";
}

const orFailed = <T>(read: () => Promise<T>): Promise<T | "failed"> => read().catch(() => "failed" as const);

export async function loadBookExtras(client: Client, userId: string, bookId: string, lessonIds: readonly string[]): Promise<BookExtras> {
  const [own, finalTest, goal, ranking, foundations, trying] = await Promise.all([
    orFailed(async () => {
      const [about, saved] = await Promise.all([loadAbout(client, userId), loadExamples(client, userId, lessonIds)]);
      return about.available && saved.available ? { hasProfile: !isEmptyAbout(about.about), examples: saved.examples } : null;
    }),
    orFailed(async () => {
      const state = await loadBookTestState(client, userId, bookId);
      const { data } = await client.from("profiles").select("timezone").eq("user_id", userId).maybeSingle();
      return { state, timeZone: data?.timezone || "UTC" };
    }),
    orFailed(async () => {
      const { available, goals } = await listGoals(client, userId);
      return available ? { goal: goals.find((g) => g.bookId === bookId)?.goal ?? null, known: [...new Set(goals.map((g) => g.goal))] } : null;
    }),
    orFailed(async () => {
      const saved = await loadBookRanking(client, userId, bookId);
      return { byLesson: saved.available && saved.rankedAt ? saved.byLesson : null };
    }),
    orFailed(async () => {
      const saved = await loadBookFoundations(client, userId, bookId);
      if (!saved.available || saved.foundAt === null) return { needs: null };
      // only links between ideas the page shows count
      const shown = new Set(lessonIds);
      const needs = new Map<string, string[]>();
      for (const [id, mine] of saved.needs) {
        const here = shown.has(id) ? mine.filter((m) => shown.has(m)) : [];
        if (here.length > 0) needs.set(id, here);
      }
      return { needs };
    }),
    orFailed(async () => {
      const { data, error } = await client.from("profiles").select("timezone").eq("user_id", userId).maybeSingle();
      if (error) throw error;
      return getActivePromotionsByBookCore(client, userId, safeTimezone(data?.timezone), [...lessonIds]);
    }),
  ]);
  return { own, finalTest, goal, ranking, foundations, trying };
}

export type LessonOrder = "usual" | "list" | "foundations";

/** The order the web's book page shows: core ideas first when ranked, the list order or foundations first when asked. */
export function orderLessons(lessons: readonly BookDetailLesson[], extras: Pick<BookExtras, "ranking" | "foundations">, order: LessonOrder): { lessons: BookDetailLesson[]; shown: "core_first" | "foundations" | "list" } {
  const byRank = extras.ranking === "failed" ? null : extras.ranking.byLesson;
  const coreOrdered = byRank !== null && byRank.size > 0 && order !== "list";
  const usual = coreOrdered ? coreFirst(lessons, (l): Tier | undefined => byRank.get(l.id)?.tier) : [...lessons];
  const needs = extras.foundations === "failed" ? null : extras.foundations.needs;
  if (order === "foundations" && needs !== null && needs.size > 0) return { lessons: foundationsFirst(usual, (l) => l.id, needs), shown: "foundations" };
  return { lessons: usual, shown: coreOrdered ? "core_first" : "list" };
}

/** An empty text removes the goal. False when it was not saved. */
export async function saveBookGoal(client: Client, userId: string, bookId: string, text: string): Promise<{ ok: true; goal: string | null } | { ok: false }> {
  const goal = text.trim() === "" ? null : cleanGoal(text);
  if (goal === null && text.trim() !== "") return { ok: false };
  try {
    await setGoal(client, userId, bookId, goal);
  } catch {
    return { ok: false };
  }
  return { ok: true, goal };
}
