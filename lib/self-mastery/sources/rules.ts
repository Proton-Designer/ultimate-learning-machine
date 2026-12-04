/** Adding a book from pasted text or a link (card F19). Shared by the screen and the server. */
export const MIN_SOURCE_CHARS = 200;
export const LINK_MAX_CHARS = 2000;
export const TOO_SHORT_MESSAGE = `That is too little text to make lessons from (at least ${MIN_SOURCE_CHARS} characters).`;
export const NO_CAPTIONS_MESSAGE = "Couldn't get the captions. Paste the transcript instead.";

export const SHORT_TRANSCRIPT_MESSAGE = `That episode's transcript is too short to make lessons from (at least ${MIN_SOURCE_CHARS} characters).`;
export const NO_TRANSCRIPT_MESSAGE = "Couldn't read that episode's transcript. Paste it instead.";

export type LinkText = { ok: true; kind: "article" | "captions" | "podcast"; title: string; author: string | null; text: string } | { ok: false; message: string };

/** A file name made from a title; the upload only reads its ".txt" end. */
export function textFileName(title: string): string {
  const base = title.replace(/[^\p{L}\p{N} _-]+/gu, " ").replace(/\s+/g, " ").trim();
  return `${Array.from(base).slice(0, 80).join("").trim() || "text"}.txt`;
}
