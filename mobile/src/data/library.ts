import { averageRetrievability } from "@/lib/self-mastery/memory-strength";
import { canOpenInReader, toReadProgress, type BookStatus, type IngestStage, type LibraryBook, type ReaderStatus } from "@/lib/self-mastery/types";

import { STATE_COLUMNS, toStrength, type StateRow } from "./card-state";
import { allRows, rowsOfIds, type Client } from "./client";

// The same list the web's Library shows (lib/self-mastery/get-library.ts), read with the person's own session.

interface BookRow {
  id: string;
  title: string;
  author: string | null;
  status: BookStatus;
  stage: IngestStage;
  progress_pct: number;
  lesson_count: number;
  cover_hue: number | null;
  created_at: string;
  ready_at: string | null;
  error_message: string | null;
  ingestion_mode: string;
  reader_status: ReaderStatus;
  reader_word_count: number | null;
  reader_source: string | null;
  reader_source_url: string | null;
  file_path: string | null;
}

const BOOK_COLUMNS = "id, title, author, status, stage, progress_pct, lesson_count, cover_hue, created_at, ready_at, error_message, ingestion_mode, reader_status, reader_word_count, reader_source, reader_source_url, file_path";

export async function loadLibrary(client: Client, userId: string, now: Date = new Date()): Promise<LibraryBook[]> {
  const found = await allRows<BookRow>((from, to) =>
    client.from("books").select(BOOK_COLUMNS).eq("user_id", userId).order("created_at", { ascending: false }).order("id").range(from, to).returns<BookRow[]>(),
  );
  // a reader import still being prepared, or failed, isn't a book yet: it must not show as an empty card
  const books = found.filter((b) => !(b.ingestion_mode === "reader" && (b.reader_status === "preparing" || b.reader_status === "failed")));
  if (books.length === 0) return [];

  const ids = books.map((b) => b.id);
  const cards = await rowsOfIds<{ id: string; book_id: string }>(ids, (group, from, to) => client.from("cards").select("id, book_id").eq("user_id", userId).in("book_id", group).order("id").range(from, to));
  const states = await rowsOfIds<StateRow>(
    cards.map((c) => c.id),
    (group, from, to) => client.from("card_states").select(STATE_COLUMNS).eq("user_id", userId).in("card_id", group).order("card_id").range(from, to).returns<StateRow[]>(),
  );
  // the place in the reader only adds a line: if it can't be read the books still show
  const { data: positions } = await client.from("reader_positions").select("book_id, word_index, client_updated_at").eq("user_id", userId).in("book_id", ids.slice(0, 100));

  const stateOf = new Map(states.map((s) => [s.card_id, s]));
  const positionOf = new Map((positions ?? []).map((p) => [p.book_id, p]));
  const cardsOf = new Map<string, string[]>();
  for (const c of cards) cardsOf.set(c.book_id, [...(cardsOf.get(c.book_id) ?? []), c.id]);

  return books.map((b) => ({
    id: b.id,
    title: b.title,
    author: b.author,
    status: b.status,
    stage: b.stage,
    progressPct: b.progress_pct,
    lessonCount: b.lesson_count,
    coverHue: b.cover_hue,
    createdAt: b.created_at,
    readyAt: b.ready_at,
    errorMessage: b.error_message,
    memoryStrength: averageRetrievability((cardsOf.get(b.id) ?? []).map((id) => toStrength(stateOf.get(id))), now),
    ingestionMode: b.ingestion_mode,
    readerStatus: b.reader_status,
    readerWordCount: b.reader_word_count,
    readerSource: b.reader_source,
    readerSourceUrl: b.reader_source_url,
    canRead: canOpenInReader({ readerStatus: b.reader_status, status: b.status, hasFile: b.file_path != null }),
    readProgress: toReadProgress(positionOf.get(b.id), b.reader_word_count),
  }));
}
