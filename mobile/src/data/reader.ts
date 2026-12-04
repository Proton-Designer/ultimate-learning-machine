// The phone reader's data. Same tables, same database function and same rules as the web's lib/reader/server/core.ts,
// which can't run on a phone (it also holds the import pipeline). Every call is made as the signed-in user (row rules apply).
import { DEFAULT_READER_SETTINGS, type ReaderDoc, type ReaderSettings } from "../../../lib/reader/types";
import { clampWpm } from "../../../lib/reader/rsvp";
import { supabase } from "@/lib/supabase";

const BOOKS_BUCKET = "books";
const DOC_URL_TTL_SECONDS = 60 * 60;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ReaderBook = { id: string; title: string; author: string | null; readerStatus: string | null; wordCount: number | null };
export type ReaderStart = { book: ReaderBook; doc: ReaderDoc | null; wordIndex: number; settings: ReaderSettings };
export type Result<T> = { ok: true; value: T } | { ok: false; message: string };

const NOT_FOUND = "That book wasn't found.";
const OFFLINE = "The book couldn't be loaded. Check your connection and try again.";

async function userId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

/** The same storage path the web writes the reader document to (lib/reader/server/paths.ts readerDocPath). */
export function readerDocPath(uid: string, bookId: string): string {
  return `${uid}/${bookId}/reader-v1.json`;
}

export async function loadReaderSettings(uid: string): Promise<ReaderSettings> {
  const { data } = await supabase
    .from("user_settings")
    .select("reader_wpm, reader_font_scale, reader_theme, reader_voice_uri, reader_speech_rate, reader_focal_lines, reader_daily_word_goal")
    .eq("user_id", uid)
    .maybeSingle();
  const d = DEFAULT_READER_SETTINGS;
  if (!data) return { ...d };
  return {
    wpm: data.reader_wpm ?? d.wpm,
    fontScale: data.reader_font_scale == null ? d.fontScale : Number(data.reader_font_scale),
    theme: (data.reader_theme ?? d.theme) as ReaderSettings["theme"],
    voiceUri: data.reader_voice_uri ?? null,
    speechRate: data.reader_speech_rate == null ? d.speechRate : Number(data.reader_speech_rate),
    focalLines: data.reader_focal_lines ?? d.focalLines,
    dailyWordGoal: data.reader_daily_word_goal ?? null,
  };
}

/** A book, its text and where the person stopped. A hidden or someone else's book is "not found", like the web. */
export async function loadReader(bookId: string): Promise<Result<ReaderStart>> {
  if (!UUID_RE.test(bookId)) return { ok: false, message: NOT_FOUND };
  const uid = await userId();
  if (!uid) return { ok: false, message: "You're signed out. Sign in again." };
  try {
    const { data: book, error: bookError } = await supabase
      .from("books")
      .select("id, title, author, reader_status, reader_word_count")
      .eq("id", bookId)
      .eq("user_id", uid)
      .is("deleted_at", null)
      .maybeSingle();
    // a read that failed is not "not found": say it couldn't be loaded, and never guess a place
    if (bookError) return { ok: false, message: OFFLINE };
    if (!book) return { ok: false, message: NOT_FOUND };
    const [position, settings] = await Promise.all([
      supabase.from("reader_positions").select("word_index").eq("user_id", uid).eq("book_id", bookId).maybeSingle(),
      loadReaderSettings(uid),
    ]);
    // A failed bookmark read must not open the book at the start: the next save (newest wins) would write over the real place.
    if (position.error) return { ok: false, message: OFFLINE };
    let doc: ReaderDoc | null = null;
    if (book.reader_status === "ready") {
      const { data: signed } = await supabase.storage.from(BOOKS_BUCKET).createSignedUrl(readerDocPath(uid, bookId), DOC_URL_TTL_SECONDS);
      if (!signed?.signedUrl) return { ok: false, message: OFFLINE };
      const res = await fetch(signed.signedUrl);
      if (!res.ok) return { ok: false, message: OFFLINE };
      doc = (await res.json()) as ReaderDoc;
    }
    return {
      ok: true,
      value: {
        book: { id: book.id, title: book.title, author: book.author, readerStatus: book.reader_status, wordCount: book.reader_word_count },
        doc,
        wordIndex: Math.max(0, position.data?.word_index ?? 0),
        settings,
      },
    };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

/** The bookmark. Same database function as the web: the newest save from any device wins. */
export async function savePosition(bookId: string, wordIndex: number, wpm: number): Promise<boolean> {
  try {
    const { error } = await supabase.rpc("reader_save_position", {
      p_book_id: bookId,
      p_word_index: Math.max(0, Math.floor(wordIndex)),
      p_wpm: clampWpm(wpm),
      p_client_updated_at: new Date().toISOString(),
    });
    return !error;
  } catch {
    return false;
  }
}

export type SettingsPatch = Partial<Pick<ReaderSettings, "wpm" | "fontScale" | "theme" | "focalLines">>;

export async function saveReaderSettings(patch: SettingsPatch): Promise<boolean> {
  const uid = await userId();
  if (!uid) return false;
  const row: Record<string, unknown> = { user_id: uid };
  if (patch.wpm !== undefined) row.reader_wpm = clampWpm(patch.wpm);
  if (patch.fontScale !== undefined) row.reader_font_scale = Math.round(Math.min(2, Math.max(0.75, patch.fontScale)) * 100) / 100;
  if (patch.theme !== undefined) row.reader_theme = patch.theme;
  if (patch.focalLines !== undefined) row.reader_focal_lines = patch.focalLines;
  try {
    const { error } = await supabase.from("user_settings").upsert(row, { onConflict: "user_id" });
    return !error;
  } catch {
    return false;
  }
}
