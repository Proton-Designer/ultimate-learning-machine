import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveLocalTime, addDaysToDateString } from "@/lib/date-utils";
import { storable } from "@/lib/self-mastery/storable-text";
import type { Database } from "@/lib/supabase/database.types";
import { answeredSince, chooseTraining, practiceState, type TrainingCard } from "./choose";
import { IMPORT_FAILED, readTrainingFile, TRAINING_MARK, type ImportResult, type StageProgress, type TrainingFile, type TrainingPage } from "./shape";

type TypedClient = SupabaseClient<Database>;

/** The person's training book, as a list (at most one is made; a list keeps every caller right if there were ever two). Throws when it can't be read. */
export async function trainingBookIds(client: TypedClient, userId: string): Promise<string[]> {
  const { data, error } = await client.from("books").select("id").eq("user_id", userId).eq("reader_source_url", TRAINING_MARK).is("deleted_at", null).order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((b) => b.id);
}

async function trainingBook(client: TypedClient, userId: string): Promise<{ id: string; title: string } | null> {
  const { data, error } = await client
    .from("books")
    .select("id, title")
    .eq("user_id", userId)
    .eq("reader_source_url", TRAINING_MARK)
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** An id worked out from the book and the practice's key, not drawn: the same file added twice makes the same rows, so progress is never lost or doubled. */
export function idFor(bookId: string, ...parts: string[]): string {
  const h = createHash("sha256").update(JSON.stringify(["ulm-training", bookId, ...parts])).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const AT_ONCE = 200;
async function inGroups<T>(rows: T[], save: (some: T[]) => PromiseLike<{ error: unknown }>): Promise<void> {
  for (let i = 0; i < rows.length; i += AT_ONCE) {
    const { error } = await save(rows.slice(i, i + AT_ONCE));
    if (error) throw error;
  }
}

const PROMPT_TYPE = { recall: "free_recall", scenario: "application" } as const;
/** One point is a sentence; several are a list, one on each line. */
export const answerText = (points: readonly string[]) => (points.length === 1 ? points[0]! : points.map((p) => `• ${p}`).join("\n"));

async function saveFile(client: TypedClient, userId: string, file: TrainingFile): Promise<{ practices: number; added: number }> {
  let book = await trainingBook(client, userId);
  if (!book) {
    const { data, error } = await client
      .from("books")
      .insert({
        user_id: userId,
        title: storable(file.title),
        status: "ready",
        stage: "done",
        progress_pct: 100,
        ready_at: new Date().toISOString(),
        ingestion_mode: "standard",
        // nothing to read: 'failed' keeps the Read button away, as for "My life lessons"
        reader_status: "failed",
        reader_error: "A training track has no text to read.",
        reader_source_url: TRAINING_MARK,
        cover_hue: 150,
      })
      .select("id, title")
      .single();
    if (error) throw error;
    // Two first files at once can each make a book: the oldest stays, the other (still empty) goes.
    book = (await trainingBook(client, userId)) ?? data;
    if (book.id !== data.id) await client.from("books").delete().eq("id", data.id).eq("user_id", userId);
  }
  const bookId = book.id;
  const count = async () => {
    const { count: n, error } = await client.from("lessons").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("book_id", bookId);
    if (error) throw error;
    return n ?? 0;
  };
  const before = await count();

  const sectionId = (stage: string) => idFor(bookId, "stage", stage);
  const practices = file.stages.flatMap((stage, s) => stage.practices.map((practice, p) => ({ stage: stage.name, practice, rank: s * 1000 + p })));
  const cards = practices.flatMap(({ practice }) =>
    practice.cards.map((card) => ({
      id: idFor(bookId, "card", practice.key, card.kind),
      lesson_id: idFor(bookId, "practice", practice.key),
      book_id: bookId,
      user_id: userId,
      prompt_type: PROMPT_TYPE[card.kind],
      prompt: storable(card.question),
      answer: storable(answerText(card.answer)),
      sort_order: card.kind === "recall" ? 0 : 1,
    })),
  );
  // Each step needs the one before it. Rows are updated in place; how well a card is known (card_states) is only ever added, never written over.
  await inGroups(
    file.stages.map((stage, s) => ({ id: sectionId(stage.name), book_id: bookId, user_id: userId, title: storable(stage.name), sort_order: s })),
    (some) => client.from("book_sections").upsert(some, { onConflict: "id" }),
  );
  await inGroups(
    practices.map(({ stage, practice, rank }) => ({
      id: idFor(bookId, "practice", practice.key),
      book_id: bookId,
      user_id: userId,
      section_id: sectionId(stage),
      title: storable(practice.title),
      core_claim: storable(answerText(practice.cards[0]!.answer)),
      mechanism: practice.why ? storable(practice.why) : null,
      action_template: practice.use ? storable(practice.use) : null,
      provenance_quote: storable(practice.source),
      rank,
    })),
    (some) => client.from("lessons").upsert(some, { onConflict: "id" }),
  );
  await inGroups(cards, (some) => client.from("cards").upsert(some, { onConflict: "id" }));
  await inGroups(
    cards.map((c) => ({ card_id: c.id, user_id: userId, book_id: bookId, state: "new" as const })),
    (some) => client.from("card_states").upsert(some, { onConflict: "card_id,user_id", ignoreDuplicates: true }),
  );
  const after = await count();
  const { error } = await client.from("books").update({ title: storable(file.title), lesson_count: after }).eq("id", bookId).eq("user_id", userId);
  if (error) throw error;
  return { practices: practices.length, added: after - before };
}

/** Adds the person's file to their training track, or updates it. A practice that isn't in the file stays as it is. Never throws. */
export async function importTraining(client: TypedClient, userId: string, raw: unknown): Promise<ImportResult> {
  const read = readTrainingFile(raw);
  if ("message" in read) return { ok: false, message: read.message };
  try {
    return { ok: true, ...(await saveFile(client, userId, read.file)) };
  } catch {
    return { ok: false, message: IMPORT_FAILED };
  }
}

interface LessonRow {
  id: string;
  title: string;
  section_id: string | null;
  action_template: string | null;
}
interface StateRow {
  card_id: string;
  state: TrainingCard["state"];
  due_at: string | null;
  stability: number | null;
  last_rating: number | null;
  reps: number;
  last_review_at: string | null;
  cards: { lesson_id: string; prompt_type: string };
}

const PAGE = 1000;

/** The track's practices in order and their cards. Hidden practices and paused cards (a practice taken on for good) are left out, as in every review. */
async function readTrack(client: TypedClient, userId: string, bookId: string): Promise<{ lessons: LessonRow[]; cards: TrainingCard[] }> {
  const lessonRows = client
    .from("lessons")
    .select("id, title, section_id, action_template")
    .eq("user_id", userId)
    .eq("book_id", bookId)
    .eq("status", "active")
    .is("hidden_at", null)
    .order("rank", { ascending: true })
    .order("id", { ascending: true })
    .limit(PAGE);
  const states = async () => {
    const out: StateRow[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await client
        .from("card_states")
        .select("card_id, state, due_at, stability, last_rating, reps, last_review_at, cards!inner(lesson_id, prompt_type, suspended_at)")
        .eq("user_id", userId)
        .eq("book_id", bookId)
        .is("cards.suspended_at", null)
        .order("card_id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      const got = (data ?? []) as unknown as StateRow[];
      out.push(...got);
      if (got.length < PAGE) return out;
    }
  };
  const [{ data: lessons, error }, rows] = await Promise.all([lessonRows, states()]);
  if (error) throw error;
  const place = new Map((lessons ?? []).map((l, i) => [l.id, i]));
  const cards = rows
    .filter((r) => place.has(r.cards.lesson_id))
    .map((r): TrainingCard => ({
      cardId: r.card_id,
      lessonId: r.cards.lesson_id,
      kind: r.cards.prompt_type === "application" ? "scenario" : "recall",
      state: r.state,
      dueAt: r.due_at,
      stability: r.stability,
      lastRating: r.last_rating,
      reps: r.reps,
      lastReviewAt: r.last_review_at,
    }))
    .sort((a, b) => place.get(a.lessonId)! - place.get(b.lessonId)!);
  return { lessons: lessons ?? [], cards };
}

export interface When {
  localDate: string;
  timezone: string;
  now: Date;
}
const dayStart = (when: When) => resolveLocalTime(when.localDate, "00:00", when.timezone);

async function introducedToday(client: TypedClient, userId: string, bookId: string, when: When): Promise<Set<string>> {
  const { data, error } = await client
    .from("reviews")
    .select("card_id")
    .eq("user_id", userId)
    .eq("book_id", bookId)
    .eq("state_before", "new")
    .gte("reviewed_at", dayStart(when).toISOString())
    .lt("reviewed_at", resolveLocalTime(addDaysToDateString(when.localDate, 1), "00:00", when.timezone).toISOString());
  if (error) throw error;
  return new Set((data ?? []).map((r) => r.card_id));
}

/** The cards of a training session opened now; empty without a track. */
export async function loadTrainingCards(client: TypedClient, userId: string, when: When): Promise<{ bookId: string | null; due: TrainingCard[]; fresh: TrainingCard[] }> {
  const book = await trainingBook(client, userId);
  if (!book) return { bookId: null, due: [], fresh: [] };
  const [{ cards }, introduced] = await Promise.all([readTrack(client, userId, book.id), introducedToday(client, userId, book.id, when)]);
  return { bookId: book.id, ...chooseTraining(cards, introduced, when.now) };
}

/** Everything the training page shows, or null when the person has no track. Throws when it can't be read: a failed read is never shown as "no track". */
export async function loadTrainingPage(client: TypedClient, userId: string, when: When): Promise<TrainingPage | null> {
  const book = await trainingBook(client, userId);
  if (!book) return null;
  const [{ lessons, cards }, introduced, sections] = await Promise.all([
    readTrack(client, userId, book.id),
    introducedToday(client, userId, book.id, when),
    client.from("book_sections").select("id, title").eq("user_id", userId).eq("book_id", book.id).order("sort_order", { ascending: true }).order("title", { ascending: true }),
  ]);
  if (sections.error) throw sections.error;
  const cardsOf = new Map<string, TrainingCard[]>();
  for (const c of cards) cardsOf.set(c.lessonId, [...(cardsOf.get(c.lessonId) ?? []), c]);
  const stages: StageProgress[] = (sections.data ?? []).flatMap((s) => {
    // a practice whose cards are all paused was taken on for good: it counts as solid
    const states = lessons.filter((l) => l.section_id === s.id).map((l) => (cardsOf.has(l.id) ? practiceState(cardsOf.get(l.id)!) : "solid"));
    if (states.length === 0) return [];
    return [{ name: s.title ?? "", practices: states.length, begun: states.filter((x) => x !== "new").length, solid: states.filter((x) => x === "solid").length }];
  });
  const chosen = chooseTraining(cards, introduced, when.now);
  const from = dayStart(when);
  const lessonOf = new Map(lessons.map((l) => [l.id, l]));
  return {
    bookId: book.id,
    title: book.title,
    stages,
    ready: chosen.due.length + chosen.fresh.length,
    answeredToday: cards.filter((c) => c.lastReviewAt !== null && Date.parse(c.lastReviewAt) >= from.getTime()).length,
    today: answeredSince(cards, from).map((c) => {
      const lesson = lessonOf.get(c.lessonId)!;
      return { lessonId: c.lessonId, cardId: c.cardId, title: lesson.title, use: lesson.action_template };
    }),
  };
}
