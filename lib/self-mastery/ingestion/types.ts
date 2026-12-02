/** Shared shapes threaded through the ingestion pipeline. Ported verbatim from
 * ULM's packages/core/src/ingestion/types.ts — pure, no I/O, no schema
 * dependency, nothing to adapt. */

// ExtractedPage and OutlineEntry live with the shared file readers (lib/file-reading), re-exported here so the pipeline's imports are unchanged.
export type { ExtractedPage, OutlineEntry } from "@/lib/file-reading/types";

export interface DetectedSection {
  title: string;
  sortOrder: number;
  pageStart: number;
  pageEnd: number;
  level: number;
}

export interface Chunk {
  text: string;
  pageStart: number;
  pageEnd: number;
  tokenCount: number;
  sortOrder: number;
  /** Index into the DetectedSection[] array this chunk falls within, if any. */
  sectionIndex: number | null;
}
