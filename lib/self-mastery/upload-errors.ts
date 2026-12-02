import { BOOK_MAX_SIZE_MESSAGE } from "@/lib/self-mastery/book-upload-limits";
import { STORAGE_REFUSED_TYPE_MESSAGE, UPLOAD_CUT_OFF_MESSAGE } from "@/lib/self-mastery/upload-sources";

/**
 * Turns whatever the browser's direct upload to Storage threw into one short sentence the person can act on. Storage's own wording is
 * never shown as it is: a too-big object, a type the storage area does not accept, and a dropped connection each get their own message.
 */
export function friendlyUploadError(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (/exceeded the maximum allowed size|payload too large|entity too large/i.test(raw)) return BOOK_MAX_SIZE_MESSAGE;
  if (/mime type|not supported|invalid_mime_type|unsupported media/i.test(raw)) return STORAGE_REFUSED_TYPE_MESSAGE;
  return UPLOAD_CUT_OFF_MESSAGE;
}
