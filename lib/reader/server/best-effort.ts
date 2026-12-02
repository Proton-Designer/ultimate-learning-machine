import "server-only";

/**
 * PLACEHOLDER until the reader card (9) copies Life OS's lib/reader/server/best-effort.ts here unchanged.
 * Book processing calls this right before it deletes a book's original file, so the reader can build its document from the
 * original first. Until the reader exists it does nothing; ingestion does not depend on it (it is best-effort by contract:
 * never throws, never waits longer than the budget).
 */
export const READER_BUILD_BUDGET_MS = 25_000;

export async function buildReaderDocBeforeGc(_db: unknown, _userId: string, _bookId: string, _budgetMs: number = READER_BUILD_BUDGET_MS): Promise<void> {
  // nothing to build yet
}
