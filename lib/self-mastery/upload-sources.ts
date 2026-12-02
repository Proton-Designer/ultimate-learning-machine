import type { LessonSourceKind } from "@/lib/self-mastery/ingestion/documents";

/**
 * What a book upload may be, decided ONLY here (server and browser share it): the stored extension, and the content types
 * Storage must report for the stored object. Nothing the browser sends (name, type, size) is trusted beyond picking the extension.
 */
export const LESSON_SOURCES: Record<LessonSourceKind, { ext: string; mimeTypes: readonly string[] }> = {
  pdf: { ext: "pdf", mimeTypes: ["application/pdf"] },
  epub: { ext: "epub", mimeTypes: ["application/epub+zip"] },
  txt: { ext: "txt", mimeTypes: ["text/plain"] },
  md: { ext: "md", mimeTypes: ["text/markdown", "text/plain"] },
};

export const ALL_SOURCE_EXTENSIONS = ["pdf", "epub", "txt", "md"] as const;

export const GENERIC_UPLOAD_ERROR = "Something went wrong uploading that file. Please try again.";
export const EMPTY_FILE_MESSAGE = "That file is empty.";
export const UPLOAD_NOT_FOUND_MESSAGE = "We couldn't find your upload. It may have been cut off. Please try again.";
export const UPLOAD_CUT_OFF_MESSAGE = "The upload was cut off. Check your connection and try again.";
/** Storage itself refused the file's type (for example a storage area set up for PDFs only). */
export const STORAGE_REFUSED_TYPE_MESSAGE = "This library's storage doesn't accept that kind of file yet. Try a PDF instead.";
export const UNSUPPORTED_BOOK_TYPE_MESSAGE = "That file type isn't supported. Upload a PDF, EPUB, TXT or Markdown file.";

/** The Content-Type the browser must upload with (browsers report "" for .md and .epub; the server names the type). */
export function mimeForExtension(ext: string): string {
  switch (ext) {
    case "pdf":
      return "application/pdf";
    case "epub":
      return "application/epub+zip";
    case "md":
      return "text/markdown";
    default:
      return "text/plain";
  }
}

/** What goes in books.reader_source for a stored extension. */
export function sourceKindForExtension(ext: string): "pdf" | "epub" | "text" {
  if (ext === "pdf") return "pdf";
  if (ext === "epub") return "epub";
  return "text";
}

/** Is this content type one Storage may report for a stored file of this kind? */
export function isAllowedStoredType(kind: LessonSourceKind, mimetype: unknown): boolean {
  return typeof mimetype === "string" && LESSON_SOURCES[kind].mimeTypes.includes(mimetype);
}
