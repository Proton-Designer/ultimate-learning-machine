/**
 * The largest book this app accepts, in bytes (50 MiB). Shared by the server and the browser (no `server-only`: the upload dialog
 * checks it before uploading, and the server checks it again against what Storage really holds).
 *
 * The limit is the app's own, not the storage bucket's: a bucket that already exists in a project keeps its own size limit
 * (possibly larger or none), so nothing here relies on it. The database also bounds `books.file_size_bytes` to this value.
 *
 * Env var override: BOOK_MAX_UPLOAD_BYTES. Raising it means raising the project's Storage upload limit and the database check
 * on `books.file_size_bytes` to match.
 */
export const BOOK_MAX_BYTES = Number(process.env.BOOK_MAX_UPLOAD_BYTES ?? 52428800);

export const BOOK_MAX_SIZE_MESSAGE = "That file is too large. Books can be up to 50 MB.";
