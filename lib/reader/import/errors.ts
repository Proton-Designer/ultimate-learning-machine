// The importer error type lives with the shared file reading code (lib/file-reading); one class, so `instanceof` works everywhere.
export { ReaderImportError, toReaderImportError, type ReaderImportErrorCode } from "@/lib/file-reading/errors";
