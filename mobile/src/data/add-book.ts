// "Add a book" on the phone: the web's own three steps through the phone route (app/api/phone).
//   1. prepareBookUpload -> the server makes the book row and a signed upload address (it checks title, size and type)
//   2. the phone uploads the file to that address in Storage, as the person
//   3. finalizeBookUpload -> the server checks what Storage holds and starts the processing
// Pasted text and a link become a .txt first, exactly like the web. A random attempt id is kept for retries, so one attempt never makes two books.
import { BOOK_MAX_BYTES, BOOK_MAX_SIZE_MESSAGE } from "@/lib/self-mastery/book-upload-limits";
import { MIN_SOURCE_CHARS, TOO_SHORT_MESSAGE, textFileName, type LinkText } from "@/lib/self-mastery/sources/rules";

import { phoneAction } from "@/lib/api";
import { supabase } from "@/lib/supabase";

const BOOKS_BUCKET = "books";

// The web's words (lib/self-mastery/upload-sources.ts). Copied, not imported: that file's types pull in the web's file readers,
// which the phone doesn't build. A test pins them equal.
export const GENERIC_UPLOAD_ERROR = "Something went wrong uploading that file. Please try again.";
export const EMPTY_FILE_MESSAGE = "That file is empty.";
export const UPLOAD_CUT_OFF_MESSAGE = "The upload was cut off. Check your connection and try again.";
export const UPLOAD_NOT_FOUND_MESSAGE = "We couldn't find your upload. It may have been cut off. Please try again.";

export type Source =
  | { kind: "file"; uri: string; name: string; size: number }
  | { kind: "paste"; text: string }
  | { kind: "link"; link: string; text: string; from: "article" | "captions" | "podcast" };

export type Added = { ok: true; bookId: string } | { ok: false; message: string };

/** One call of a web action through the phone route (lib/api.ts phoneAction): its answer, or the plain message it failed with. */
export async function callAction<T>(action: string, args: unknown[]): Promise<{ ok: true; result: T } | { ok: false; message: string }> {
  try {
    return { ok: true, result: await phoneAction<T>(action, args) };
  } catch (e) {
    return { ok: false, message: e instanceof Error && e.message ? e.message : "Something went wrong. Try again." };
  }
}

/**
 * A made-up v4 UUID for this attempt (kept for its retries). Math.random, not crypto: the phone's engine has no global crypto, and this id
 * is not a secret (it only stops one attempt from making two books). Same way as data/recall.ts newRecallId.
 */
export const attemptUuid = (random: () => number = Math.random) =>
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const n = Math.floor(random() * 16);
    return (c === "x" ? n : (n % 4) + 8).toString(16);
  });

/** Reads a link's text on the server (an article, a YouTube video's captions or a podcast's transcript), like the web's "Link" tab. */
export async function readLink(link: string): Promise<LinkText> {
  const r = await callAction<LinkText>("readLink", [link.trim()]);
  return r.ok ? r.result : { ok: false, message: r.message };
}

/** What a text source is checked for before anything is sent (the server checks again). */
export function textProblem(text: string): string | null {
  if (text.trim().length < MIN_SOURCE_CHARS) return TOO_SHORT_MESSAGE;
  return null;
}

async function bodyOf(source: Source): Promise<{ body: ArrayBuffer; name: string; size: number }> {
  if (source.kind === "file") {
    const res = await fetch(source.uri);
    const body = await res.arrayBuffer();
    return { body, name: source.name, size: body.byteLength };
  }
  const bytes = new TextEncoder().encode(source.text);
  return { body: bytes.buffer as ArrayBuffer, name: "", size: bytes.byteLength };
}

/**
 * One attempt to add a book, kept across retries (the web's upload dialog, components/upload/upload-book-dialog.tsx):
 * - id: the attempt id; the server finds the same unfinished book with it, so one attempt never makes two books.
 * - key: what the attempt was made with (title, author, mode, source). A change means a new attempt: the old one is taken back out.
 * - uploaded: once the file is in Storage, a retry only finishes it (finishing twice is safe), it never prepares again.
 */
export interface Attempt {
  id: string | null;
  key: string | null;
  uploaded: { bookId: string; path: string } | null;
}
export const newAttempt = (): Attempt => ({ id: null, key: null, uploaded: null });

type Input = { title: string; author: string; mode: "standard" | "batch"; source: Source };

function keyOf({ title, author, mode, source }: Input): string {
  const what = source.kind === "file" ? [source.uri, source.name, source.size] : source.kind === "paste" ? [source.text] : [source.link, source.text];
  return JSON.stringify([source.kind, ...what, title.trim(), author.trim(), mode]);
}

/** Takes an unfinished attempt back out (only a book of this person that is still "uploading"; one that moved on is left alone). */
export async function cancelAttempt(attempt: Attempt): Promise<void> {
  const id = attempt.uploaded?.bookId ?? attempt.id;
  if (!id) return;
  const r = await callAction<void>("cancelBookUpload", [id]);
  if (r.ok) Object.assign(attempt, newAttempt());
}

export async function addBook(input: Input, attempt: Attempt): Promise<Added> {
  const { title, author, mode, source } = input;
  if (source.kind !== "file") {
    const problem = textProblem(source.text);
    if (problem) return { ok: false, message: problem };
  } else {
    // checked before the whole file is read into memory
    if (source.size === 0) return { ok: false, message: EMPTY_FILE_MESSAGE };
    if (source.size > BOOK_MAX_BYTES) return { ok: false, message: BOOK_MAX_SIZE_MESSAGE };
  }

  // a retry is only a retry of the SAME book; otherwise the old attempt is taken out and this one starts from nothing
  const key = keyOf(input);
  if (attempt.key !== null && attempt.key !== key && (attempt.id || attempt.uploaded)) await cancelAttempt(attempt);
  if (attempt.key !== key) Object.assign(attempt, newAttempt());
  attempt.key = key;

  if (!attempt.uploaded) {
    let file: { body: ArrayBuffer; name: string; size: number };
    try {
      file = await bodyOf(source);
    } catch {
      return { ok: false, message: GENERIC_UPLOAD_ERROR };
    }
    if (file.size === 0) return { ok: false, message: EMPTY_FILE_MESSAGE };
    if (file.size > BOOK_MAX_BYTES) return { ok: false, message: BOOK_MAX_SIZE_MESSAGE };
    const name = source.kind === "file" ? file.name : textFileName(title);
    const origin = source.kind === "paste" ? { from: "paste" } : source.kind === "link" ? { from: source.from, link: source.link } : undefined;

    attempt.id ??= attemptUuid();
    const prepared = await callAction<{ ok: true; bookId: string; path: string; token: string; contentType: string } | { ok: false; message: string }>(
      "prepareBookUpload",
      [title.trim(), author.trim(), mode, file.size, name, attempt.id, origin],
    );
    if (!prepared.ok) return { ok: false, message: UPLOAD_CUT_OFF_MESSAGE };
    // a refusal is not proof that nothing exists: the attempt id stays, so the same retry finds that book
    if (!prepared.result.ok) return prepared.result;
    const { bookId, path, token, contentType } = prepared.result;

    try {
      const { error } = await supabase.storage.from(BOOKS_BUCKET).uploadToSignedUrl(path, token, file.body, { contentType });
      if (error) throw error;
    } catch {
      // the upload failed: take the unfinished book out; the attempt is dropped only once that is confirmed
      const gone = await callAction<void>("cancelBookUpload", [bookId]);
      if (gone.ok) Object.assign(attempt, newAttempt(), { key });
      return { ok: false, message: UPLOAD_CUT_OFF_MESSAGE };
    }
    attempt.uploaded = { bookId, path };
  }

  const { bookId, path } = attempt.uploaded;
  const done = await callAction<{ ok: true; bookId: string } | { ok: false; message: string; removed?: true }>("finalizeBookUpload", [bookId, path]);
  // no answer: the book may or may not be queued, so nothing is removed; trying again only finishes it
  if (!done.ok) return { ok: false, message: UPLOAD_CUT_OFF_MESSAGE };
  if (!done.result.ok) {
    if (done.result.message === UPLOAD_NOT_FOUND_MESSAGE) attempt.uploaded = null; // the file isn't in Storage: the retry puts it there again
    if (done.result.removed) Object.assign(attempt, newAttempt()); // the server removed it for sure: the next try is a new book
    return { ok: false, message: done.result.message };
  }
  Object.assign(attempt, newAttempt()); // done: leaving the screen must not cancel it
  return { ok: true, bookId };
}

/** "Try again" on a book that couldn't be processed. */
export async function retryBook(bookId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const r = await callAction<{ ok: true } | { ok: false; message: string }>("retryBookIngestion", [bookId]);
  return r.ok ? r.result : { ok: false, message: r.message };
}
