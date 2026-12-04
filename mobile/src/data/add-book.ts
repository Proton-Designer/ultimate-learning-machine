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

/** A made-up UUID for this attempt (kept for its retries). Hermes has crypto.getRandomValues. */
export function attemptUuid(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const b = random(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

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

export async function addBook(input: { title: string; author: string; mode: "standard" | "batch"; source: Source; attemptId: string }): Promise<Added> {
  const { title, author, mode, source, attemptId } = input;
  if (source.kind !== "file") {
    const problem = textProblem(source.text);
    if (problem) return { ok: false, message: problem };
  }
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

  const prepared = await callAction<{ ok: true; bookId: string; path: string; token: string; contentType: string } | { ok: false; message: string }>(
    "prepareBookUpload",
    [title.trim(), author.trim(), mode, file.size, name, attemptId, origin],
  );
  if (!prepared.ok) return prepared;
  if (!prepared.result.ok) return prepared.result;
  const { bookId, path, token, contentType } = prepared.result;

  const { error } = await supabase.storage.from(BOOKS_BUCKET).uploadToSignedUrl(path, token, file.body, { contentType });
  if (error) return { ok: false, message: UPLOAD_CUT_OFF_MESSAGE };

  const done = await callAction<{ ok: true; bookId: string } | { ok: false; message: string }>("finalizeBookUpload", [bookId, path]);
  if (!done.ok) return { ok: false, message: UPLOAD_CUT_OFF_MESSAGE };
  return done.result.ok ? { ok: true, bookId } : done.result;
}

/** "Try again" on a book that couldn't be processed. */
export async function retryBook(bookId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const r = await callAction<{ ok: true } | { ok: false; message: string }>("retryBookIngestion", [bookId]);
  return r.ok ? r.result : { ok: false, message: r.message };
}
