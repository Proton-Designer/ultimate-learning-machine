"use server";

import { originColumns, type TextOrigin } from "@/lib/self-mastery/sources/origin";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/auth";
import { untypedFrom, untypedRpc } from "@/lib/self-mastery/untyped-from";
import { hasAgentConnector } from "@/lib/agent-jobs/core";
import { routeAiRequest } from "@/lib/agent-jobs/route";
import { isRetryableBookError, NO_KEY_MESSAGE } from "@/lib/self-mastery/ingestion/failure-messages";
import { lessonSourceKind, type LessonSourceKind } from "@/lib/self-mastery/ingestion/documents";
import { isIngestionAvailable, INGESTION_UNAVAILABLE_MESSAGE } from "@/lib/self-mastery/ingestion-availability";
import { hasUsableIngestionKey, ingestionNoKeyMessage } from "@/lib/ai/gateway";
import { BOOK_MAX_BYTES, BOOK_MAX_SIZE_MESSAGE } from "@/lib/self-mastery/book-upload-limits";
import { readStoredObjectInfo } from "@/lib/self-mastery/stored-object";
import {
  ALL_SOURCE_EXTENSIONS,
  LESSON_SOURCES,
  UNSUPPORTED_BOOK_TYPE_MESSAGE,
  GENERIC_UPLOAD_ERROR,
  EMPTY_FILE_MESSAGE,
  UPLOAD_NOT_FOUND_MESSAGE,
  isAllowedStoredType,
  mimeForExtension,
  sourceKindForExtension,
} from "@/lib/self-mastery/upload-sources";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";
import { linesOf, NOTES_MAX_CHARS } from "@/lib/self-mastery/learning-notes/lines";
import { keepNotes } from "@/lib/self-mastery/learning-notes/store";

/**
 * The provenance drill-down's second block ("In context, from the book"): fetched when it is opened, never preloaded with the
 * lesson list. One column, one row; nothing else about the chunk (embedding, token count) leaves the server.
 */
export async function fetchSourceChunkText(sourceChunkId: string): Promise<string | null> {
  const { supabase, userId } = await requireUser();
  const { data, error } = await untypedFrom(supabase, "source_chunks")
    .select("text")
    .eq("id", sourceChunkId)
    .eq("user_id", userId)
    .maybeSingle()
    .returns<{ text: string } | null>();
  if (error) throw error;
  return data?.text ?? null;
}


/**
 * The three steps of adding a book. The server decides everything that matters; the browser only picks a file:
 *   1. prepareBookUpload  - checks the title and the file NAME's extension, creates the book row, and chooses the storage path itself
 *                           (<user id>/<book id>.<ext>, the book id is a random id from the database). Mints a signed upload address
 *                           for exactly that path. Nothing about the path, size or type sent by the browser is trusted.
 *   2. (the browser uploads straight to Storage, so the file never passes through a server action)
 *   3. finalizeBookUpload - asks STORAGE what was really stored (size and content type, from the object's own metadata) and its first
 *                           bytes; a file that is too big, the wrong type, empty or not what its extension says is removed together with
 *                           its row. Only then is the book queued for processing.
 * cancelBookUpload removes a half-done upload (file and row). Every action checks the session itself and acts as that person
 * (their own database client; row-level security and the folder rules of the storage bucket apply).
 */

export interface UploadBookResult {
  ok: true;
  bookId: string;
}
export interface UploadBookError {
  ok: false;
  message: string;
  /** The server is SURE it removed this upload (its file and its row): the screen must start a fresh attempt next time, not ask to finish this one. */
  removed?: true;
}
export interface PrepareBookUploadResult {
  ok: true;
  bookId: string;
  path: string;
  token: string;
  /** The Content-Type the browser must upload with (named by the server, never taken from the browser). */
  contentType: string;
}

const BOOKS_BUCKET = "books";
const ATTEMPT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NOT_A_VALID_FILE: Record<LessonSourceKind, string> = {
  pdf: "That file isn't a valid PDF. Check it opens on your device, then try again.",
  epub: "That file isn't a valid EPUB. Check it opens on your device, then try again.",
  txt: "That file isn't readable text. Upload a plain text (TXT) file.",
  md: "That file isn't readable text. Upload a Markdown (MD) file.",
};

/**
 * Reads the first bytes of the stored object (a ranged GET on a short-lived signed URL) and checks they match what the extension
 * claims: %PDF, a zip (EPUB), or text with no NUL bytes. If the bytes cannot be fetched at all this says "fine": the worker's own
 * chunking stage checks the file again and fails the book with a specific message, so an unavailable sniff must not block a good upload.
 */
async function storedBytesMatch(supabase: Awaited<ReturnType<typeof requireUser>>["supabase"], path: string, kind: LessonSourceKind): Promise<boolean> {
  try {
    const { data, error } = await supabase.storage.from(BOOKS_BUCKET).createSignedUrl(path, 60);
    if (error || !data?.signedUrl) return true;
    const res = await fetch(data.signedUrl, { headers: { Range: "bytes=0-4095" } });
    if (!res.ok) return true;
    const head = new Uint8Array(await res.arrayBuffer()).subarray(0, 4096);
    if (head.length === 0) return false;
    if (kind === "pdf") return head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46;
    if (kind === "epub") return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
    return !head.includes(0);
  } catch {
    return true;
  }
}

export async function prepareBookUpload(
  title: string,
  author: string,
  ingestionMode: "standard" | "batch",
  fileSizeBytes: number,
  /** The picked file's NAME; only its extension is used (to choose the stored extension and content type). */
  filename: string,
  /**
   * A random id the screen makes once per attempt and keeps for every retry of it. If a first try got no answer but did create the book,
   * the retry carries the same id, finds that row and reuses it, so one attempt can never make two books. Anything that is not a UUID is ignored.
   */
  attemptId?: string,
  /** For a .txt made here from a paste, a link or a podcast transcript: where it came from, so the library can say it. */
  origin?: TextOrigin,
  /** "What do you want to learn?": the person's notes, folded into the lessons once the book has them. */
  learn?: string,
): Promise<PrepareBookUploadResult | UploadBookError> {
  const { supabase, userId } = await requireUser();

  const sourceKind = lessonSourceKind(filename);
  if (!sourceKind) return { ok: false, message: UNSUPPORTED_BOOK_TYPE_MESSAGE };
  const sourceExt = LESSON_SOURCES[sourceKind].ext;

  // Refuse on the SERVER, not only by hiding the button: with nothing consuming the queue, a successful upload would strand the
  // book at "processing" forever.
  if (!(await isIngestionAvailable())) return { ok: false, message: INGESTION_UNAVAILABLE_MESSAGE };

  const trimmedTitle = typeof title === "string" ? storable(title).trim() : "";
  if (!trimmedTitle) return { ok: false, message: "Give this book a title." };
  if (trimmedTitle.length > 300) return { ok: false, message: "That title is too long." };

  const notes = typeof learn === "string" ? storable(learn).trim() : "";
  if (notes.length > NOTES_MAX_CHARS) return { ok: false, message: `Your notes are longer than ${NOTES_MAX_CHARS.toLocaleString("en-US")} characters. Shorten them, or add the rest on the book's page later.` };

  // The size the browser reports is only used to refuse early; finalizeBookUpload checks what Storage really holds.
  if (!(fileSizeBytes > 0)) return { ok: false, message: EMPTY_FILE_MESSAGE };
  if (fileSizeBytes > BOOK_MAX_BYTES) return { ok: false, message: BOOK_MAX_SIZE_MESSAGE };

  // Anything other than the literal "batch" is "standard" (the column's default), never the other way round.
  const resolvedIngestionMode: "standard" | "batch" = ingestionMode === "batch" ? "batch" : "standard";

  const wantedId = typeof attemptId === "string" && ATTEMPT_ID_PATTERN.test(attemptId) ? attemptId : null;
  const { data: inserted, error: insertError } = await untypedFrom(supabase, "books")
    .insert({
      ...(wantedId ? { id: wantedId } : {}),
      user_id: userId,
      title: trimmedTitle,
      author: typeof author === "string" ? cutWhole(storable(author).trim(), 300) || null : null,
      status: "uploading",
      stage: "queued",
      progress_pct: 0,
      ingestion_mode: resolvedIngestionMode,
      reader_source: sourceKindForExtension(sourceExt),
      ...(sourceExt === "txt" ? originColumns(origin) : null),
    })
    .select("id")
    .single()
    .returns<{ id: string }>();
  let bookId: string;
  let reused = false;
  if (insertError) {
    // The same attempt again (the first try's answer never arrived): its row is already there, still 'uploading' and the caller's own. Reuse it.
    // The row is looked up by the caller's own id AND the attempt id, so another person's row (or any other kind of row) is never taken over.
    if (!wantedId || (insertError as { code?: string }).code !== "23505") return { ok: false, message: GENERIC_UPLOAD_ERROR };
    const { data: earlier } = await untypedFrom(supabase, "books")
      .select("id, status")
      .eq("id", wantedId)
      .eq("user_id", userId)
      .maybeSingle()
      .returns<{ id: string; status: string } | null>();
    if (!earlier || earlier.status !== "uploading") return { ok: false, message: GENERIC_UPLOAD_ERROR };
    bookId = earlier.id;
    reused = true;
  } else {
    bookId = inserted.id;
  }
  // Before the upload, so a book never goes on without the notes the person gave with it. The unfinished book stays: the same retry finds it, closing takes it out.
  if (linesOf(notes).length > 0 && !(await keepNotes(supabase, userId, bookId, notes))) {
    return { ok: false, message: "Your notes on what you want to learn couldn't be saved. Try again, or empty that box and add them on the book's page once it's ready." };
  }
  const path = `${userId}/${bookId}.${sourceExt}`;

  // A retry of the same attempt may find its file already stored (the first try's upload went through): the new address may overwrite it.
  const { data: signed, error: signError } = await supabase.storage.from(BOOKS_BUCKET).createSignedUploadUrl(path, ...(reused ? [{ upsert: true }] : []));
  if (signError) {
    await untypedFrom(supabase, "books").delete().eq("id", bookId);
    return { ok: false, message: GENERIC_UPLOAD_ERROR };
  }

  return { ok: true, bookId, path, token: signed.token, contentType: mimeForExtension(sourceExt) };
}

/**
 * Makes sure the book has its processing job. "ok" when the job exists after this call: it was inserted, or it was already there (one job per
 * book, so a duplicate means another try made it), or the insert's answer was lost but a look finds it. "unknown" when it cannot be told.
 */
async function ensureIngestionJob(supabase: Awaited<ReturnType<typeof requireUser>>["supabase"], userId: string, bookId: string): Promise<"ok" | "unknown"> {
  const { error } = await untypedFrom(supabase, "ingestion_jobs").insert({ book_id: bookId, user_id: userId, stage: "queued" });
  if (!error || (error as { code?: string }).code === "23505") return "ok";
  const { data, error: lookupError } = await untypedFrom(supabase, "ingestion_jobs").select("book_id").eq("book_id", bookId).maybeSingle().returns<{ book_id: string } | null>();
  return !lookupError && data ? "ok" : "unknown";
}

/**
 * Removes a rejected upload: its file (whichever extension it was stored under) and its row. Both are tried even if the first fails, and it never
 * throws. True ONLY when both answered without an error: that is the only time anyone may say the upload is gone.
 */
async function removeUpload(supabase: Awaited<ReturnType<typeof requireUser>>["supabase"], userId: string, bookId: string): Promise<boolean> {
  let fileGone = false;
  try {
    const { error } = await supabase.storage.from(BOOKS_BUCKET).remove(ALL_SOURCE_EXTENSIONS.map((ext) => `${userId}/${bookId}.${ext}`));
    fileGone = !error;
  } catch {
    // the answer is "not removed"
  }
  let rowGone = false;
  try {
    const { error } = await untypedFrom(supabase, "books").delete().eq("id", bookId);
    rowGone = !error;
  } catch {
    // the answer is "not removed"
  }
  return fileGone && rowGone;
}

/** Removes a rejected upload. It says `removed: true` (so the screen drops the attempt) only when the removal really worked; otherwise the same message without it. */
async function refuseAndRemove(supabase: Awaited<ReturnType<typeof requireUser>>["supabase"], userId: string, bookId: string, message: string): Promise<UploadBookError> {
  const removed = await removeUpload(supabase, userId, bookId);
  return removed ? { ok: false, message, removed: true } : { ok: false, message };
}

/**
 * What finalize answers for a book that is no longer 'uploading', or null while it still is (the work is still to do).
 * A book taken in from THIS file is done: finalizing twice (the first try's answer never arrived, or two at once) is the same as finalizing
 * once. One still 'processing' gets its job made if it has none (the status change can go through while the job insert's answer is lost); one
 * the worker has already moved on ('ready', 'failed') is done as it is. Any other state is an error.
 */
async function answerFromBook(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  userId: string,
  bookId: string,
  path: string,
  book: { status: string; file_path: string | null },
): Promise<UploadBookResult | UploadBookError | null> {
  if (book.status === "uploading") return null;
  if (book.file_path !== path) return { ok: false, message: GENERIC_UPLOAD_ERROR };
  if (book.status === "processing" && (await ensureIngestionJob(supabase, userId, bookId)) === "unknown") return { ok: false, message: GENERIC_UPLOAD_ERROR };
  return { ok: true, bookId };
}

/** Looks at the caller's own book again (after a conditional change reached no row) and answers from what is there. */
async function lookAgainAndAnswer(supabase: Awaited<ReturnType<typeof requireUser>>["supabase"], userId: string, bookId: string, path: string): Promise<UploadBookResult | UploadBookError> {
  const { data: now, error } = await untypedFrom(supabase, "books")
    .select("id, status, file_path")
    .eq("id", bookId)
    .eq("user_id", userId)
    .maybeSingle()
    .returns<{ id: string; status: string; file_path: string | null } | null>();
  if (error || !now) return { ok: false, message: GENERIC_UPLOAD_ERROR };
  // Still 'uploading' although the change reached no row: nothing can be said for sure, so it is not done.
  return (await answerFromBook(supabase, userId, bookId, path, now)) ?? { ok: false, message: GENERIC_UPLOAD_ERROR };
}

export async function finalizeBookUpload(bookId: string, path: string): Promise<UploadBookResult | UploadBookError> {
  const { supabase, userId } = await requireUser();

  // The path is recomputed from THIS request's own user and the book id: a client can neither point finalize at someone else's
  // object nor smuggle in an extension we do not accept.
  const pathKind = lessonSourceKind(path);
  const sourceExt = pathKind ? LESSON_SOURCES[pathKind].ext : null;
  const expectedPath = `${userId}/${bookId}.${sourceExt}`;
  if (!pathKind || !sourceExt || path !== expectedPath) return { ok: false, message: GENERIC_UPLOAD_ERROR };

  const { data: bookRow, error: bookFetchError } = await untypedFrom(supabase, "books")
    .select("id, status, file_path")
    .eq("id", bookId)
    .eq("user_id", userId)
    .maybeSingle()
    .returns<{ id: string; status: string; file_path: string | null } | null>();
  if (bookFetchError || !bookRow) return { ok: false, message: GENERIC_UPLOAD_ERROR };
  const settled = await answerFromBook(supabase, userId, bookId, path, bookRow);
  if (settled) return settled;

  // What Storage really holds: size and content type from the object's own metadata, never from the browser.
  const stored = await readStoredObjectInfo(supabase, userId, path);
  if (stored.status === "error") return { ok: false, message: GENERIC_UPLOAD_ERROR };
  if (stored.status === "missing") return { ok: false, message: UPLOAD_NOT_FOUND_MESSAGE };
  const sizeBytes = stored.size ?? 0;
  if (sizeBytes <= 0) {
    return refuseAndRemove(supabase, userId, bookId, EMPTY_FILE_MESSAGE);
  }
  if (sizeBytes > BOOK_MAX_BYTES) {
    return refuseAndRemove(supabase, userId, bookId, BOOK_MAX_SIZE_MESSAGE);
  }
  if (!isAllowedStoredType(pathKind, stored.mimetype)) {
    return refuseAndRemove(supabase, userId, bookId, UNSUPPORTED_BOOK_TYPE_MESSAGE);
  }
  if (!(await storedBytesMatch(supabase, path, pathKind))) {
    return refuseAndRemove(supabase, userId, bookId, NOT_A_VALID_FILE[pathKind]);
  }

  // No usable key for this person's chosen provider: keep the book (and its file, so it can be read and a later "Try again" has
  // something to run), mark it failed with the retryable no-key message, and queue NO job (a job with no key would only burn its
  // attempts). With no key but a connected agent, the book is queued as usual and the agent does the model steps.
  const keyCheck = await hasUsableIngestionKey(supabase, userId);
  const agentWillDoIt = !keyCheck.usable && (await hasAgentConnector(supabase, userId, new Date()));
  if (!keyCheck.usable && !agentWillDoIt) {
    // Only while the book is still 'uploading': a slower first try must never pull a book the other try already finished back to 'failed'.
    const { data: noKeyChanged, error: noKeyError } = await untypedFrom(supabase, "books")
      .update({ file_path: path, status: "failed", error_message: NO_KEY_MESSAGE, file_size_bytes: sizeBytes })
      .eq("id", bookId)
      .eq("user_id", userId)
      .eq("status", "uploading")
      .select("id")
      .returns<{ id: string }[]>();
    if (noKeyError) return { ok: false, message: GENERIC_UPLOAD_ERROR };
    if ((noKeyChanged ?? []).length === 0) return lookAgainAndAnswer(supabase, userId, bookId, path);
    revalidatePath("/library");
    return { ok: true, bookId };
  }

  // Only while the book is still 'uploading' (the same reason): if no row changed, look again and answer from what is there.
  const { data: changed, error: updateError } = await untypedFrom(supabase, "books")
    .update({ file_path: path, status: "processing", file_size_bytes: sizeBytes })
    .eq("id", bookId)
    .eq("user_id", userId)
    .eq("status", "uploading")
    .select("id")
    .returns<{ id: string }[]>();
  if (updateError) return { ok: false, message: GENERIC_UPLOAD_ERROR };
  if ((changed ?? []).length === 0) return lookAgainAndAnswer(supabase, userId, bookId, path);

  // NOTHING is deleted after an unclear answer: the insert may well have gone through. If the answer cannot be settled the book stays
  // 'processing' with its file; a retry (same book, same file) makes the job, and a book left with no job is failed with a "Try again" by the
  // stuck-book sweep after ten minutes, so it cannot stay on "Processing" for ever.
  if ((await ensureIngestionJob(supabase, userId, bookId)) === "unknown") return { ok: false, message: GENERIC_UPLOAD_ERROR };

  revalidatePath("/library");
  return { ok: true, bookId };
}

/**
 * Called by the screen in every failure branch after prepare succeeded (the upload itself failing, the connection cut off, finalize
 * refusing) and when the person cancels, so no book row stays at "uploading" and no file is left behind. Only touches the caller's
 * own book, and only while it is still "uploading": a book that already moved on is left alone.
 */
export async function cancelBookUpload(bookId: string): Promise<void> {
  const { supabase, userId } = await requireUser();

  const { data: bookRow } = await untypedFrom(supabase, "books")
    .select("id, status")
    .eq("id", bookId)
    .eq("user_id", userId)
    .maybeSingle()
    .returns<{ id: string; status: string } | null>();
  if (!bookRow || bookRow.status !== "uploading") return;

  await removeUpload(supabase, userId, bookId);
}

/** How a book the person uploads would be processed: with their own key ("inline"), by a connected agent ("queue"), or not at all yet ("none"). Display only. */
export async function getBookProcessingRoute(): Promise<"inline" | "queue" | "none"> {
  const { supabase, userId } = await requireUser();
  return routeAiRequest(supabase, userId, new Date());
}


/**
 * "Try again" on a failed book: puts it back at the start of the queue through `retry_book_ingestion` (271), a
 * SECURITY DEFINER function that checks the caller owns the book (no service-role key here). Refuses first, on the server,
 * for what a retry cannot fix or cannot run: a failure about the file itself (scanned, password, damaged, too long: it
 * would fail the same way), the ingestion driver being down, or no usable AI key (the same two gates upload has, for the
 * same reason: a retry queued behind nothing would sit at "processing" forever).
 */
export async function retryBookIngestion(bookId: string): Promise<{ ok: true } | UploadBookError> {
  const { supabase, userId } = await requireUser();
  const cantRetry = "This book can't be retried.";

  const { data: book } = await untypedFrom(supabase, "books")
    .select("id, status, error_message")
    .eq("id", bookId)
    .eq("user_id", userId)
    .maybeSingle()
    .returns<{ id: string; status: string; error_message: string | null } | null>();
  if (!book || book.status !== "failed") return { ok: false, message: cantRetry };
  if (!isRetryableBookError(book.error_message)) return { ok: false, message: book.error_message ?? cantRetry };

  if (!(await isIngestionAvailable())) return { ok: false, message: INGESTION_UNAVAILABLE_MESSAGE };
  const keyCheck = await hasUsableIngestionKey(supabase, userId);
  if (!keyCheck.usable && !(await hasAgentConnector(supabase, userId, new Date()))) return { ok: false, message: ingestionNoKeyMessage(keyCheck.providerLabel) };

  const { data, error } = await untypedRpc<string>(supabase, "retry_book_ingestion", { p_book_id: bookId });
  if (error) return { ok: false, message: "Couldn't restart this book. Please try again." };
  if (data === "file_gone") return { ok: false, message: "The original file is no longer stored, so this book can't be run again. Upload it again." };
  if (data === "has_history") return { ok: false, message: "You've already studied or promoted lessons from this book, so it can't be rerun from scratch without losing that. Upload the file again as a new book." };
  if (data !== "retried") return { ok: false, message: cantRetry };

  revalidatePath("/library");
  return { ok: true };
}


/**
 * Cancels the agent's remaining work on a book that is still processing and fails the book RETRYABLY (the database function cancel_book_agent_work):
 * the queued steps are cancelled and "Try again" starts the book over. Owner only (the function acts as the caller).
 */
export async function cancelAgentBookWork(bookId: string): Promise<{ ok: boolean }> {
  const { supabase } = await requireUser();
  const { error } = await untypedRpc<number>(supabase, "cancel_book_agent_work", { p_book_id: bookId });
  if (error) return { ok: false };
  revalidatePath("/library");
  revalidatePath(`/library/${bookId}`);
  return { ok: true };
}
