// PDF text extraction moved to the shared file readers (lib/file-reading/pdf-extract.ts) so the reader and book processing
// do not import each other. Re-exported here so the pipeline's imports (and test mocks of "./pdf") are unchanged.
export * from "@/lib/file-reading/pdf-extract";
