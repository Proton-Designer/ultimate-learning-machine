import { describe, it, expect, vi, beforeEach } from "vitest";
import { BOOK_MAX_BYTES, BOOK_MAX_SIZE_MESSAGE } from "@/lib/self-mastery/book-upload-limits";

/**
 * The chunking stage opens a stored file with the service key, which bypasses Storage's own per-folder rules. So it must
 * (1) only open a path inside the job owner's folder, and (2) refuse a file over the upload limit before reading it.
 */

const loadPdfMock = vi.fn();
vi.mock("../pdf", async () => ({
  ...(await vi.importActual<typeof import("../pdf")>("../pdf")),
  loadPdf: (...a: unknown[]) => loadPdfMock(...a),
  extractPages: vi.fn(async () => []),
  extractOutline: vi.fn(async () => []),
}));

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

function makeSupabase(book: { file_path: string; file_size_bytes?: number | null }, blob: { size: number; arrayBuffer: () => Promise<ArrayBuffer> }) {
  const bookUpdates: Record<string, unknown>[] = [];
  const download = vi.fn(async () => ({ data: blob, error: null }));
  const chain = (table: string) => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "insert", "delete", "eq", "in", "order", "returns"]) c[m] = vi.fn(() => c);
    c.update = vi.fn((vals: Record<string, unknown>) => {
      if (table === "books") bookUpdates.push(vals);
      return c;
    });
    c.single = vi.fn(async () => (table === "books" ? { data: book, error: null } : { data: null, error: null }));
    c.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null });
    return c;
  };
  return { bookUpdates, download, supabase: { from: (t: string) => chain(t), storage: { from: () => ({ download }) } } };
}

const ctxFor = (supabase: unknown) => ({ job: { id: "job-1", book_id: "book-1", user_id: OWNER, cursor_chunk_index: null } as never, supabase: supabase as never });
const smallBlob = () => ({ size: 10, arrayBuffer: vi.fn(async () => new ArrayBuffer(10)) });

describe("chunking stage: file safety", () => {
  beforeEach(() => {
    vi.resetModules();
    loadPdfMock.mockReset().mockResolvedValue({});
  });

  it.each([
    [`${OTHER}/book.pdf`, "another user's folder"],
    [`${OWNER}/../${OTHER}/book.pdf`, "a parent segment"],
    [`${OWNER}/%2e%2e/${OTHER}/book.pdf`, "an encoded parent segment"],
    [`/${OWNER}/book.pdf`, "a leading slash"],
    [`book.pdf`, "no folder at all"],
  ])("fails the book without opening %s (%s)", async (path) => {
    const blob = smallBlob();
    const { supabase, download, bookUpdates } = makeSupabase({ file_path: path }, blob);
    const { STAGE_HANDLERS } = await import("../worker-stages");

    const result = await STAGE_HANDLERS.chunking!(ctxFor(supabase));

    expect(result.nextStage).toBe("failed");
    expect(download).not.toHaveBeenCalled();
    expect(blob.arrayBuffer).not.toHaveBeenCalled();
    expect(bookUpdates).toHaveLength(1);
    expect(bookUpdates[0]).toMatchObject({ status: "failed" });
    expect(String(bookUpdates[0]!.error_message)).not.toContain(OTHER); // the message never repeats the foreign path
  });

  it("refuses, before downloading, a file whose recorded size is over the upload limit", async () => {
    const blob = smallBlob();
    const { supabase, download, bookUpdates } = makeSupabase({ file_path: `${OWNER}/big.pdf`, file_size_bytes: BOOK_MAX_BYTES + 1 }, blob);
    const { STAGE_HANDLERS } = await import("../worker-stages");

    const result = await STAGE_HANDLERS.chunking!(ctxFor(supabase));

    expect(result.nextStage).toBe("failed");
    expect(download).not.toHaveBeenCalled();
    expect(bookUpdates[0]).toMatchObject({ status: "failed", error_message: BOOK_MAX_SIZE_MESSAGE });
  });

  it("refuses, before reading its bytes, a downloaded file over the limit even when the recorded size is missing or small", async () => {
    for (const recorded of [null, 5]) {
      vi.resetModules();
      const blob = { size: BOOK_MAX_BYTES + 1, arrayBuffer: vi.fn(async () => new ArrayBuffer(0)) };
      const { supabase, download, bookUpdates } = makeSupabase({ file_path: `${OWNER}/big.pdf`, file_size_bytes: recorded }, blob);
      const { STAGE_HANDLERS } = await import("../worker-stages");

      const result = await STAGE_HANDLERS.chunking!(ctxFor(supabase));

      expect(result.nextStage).toBe("failed");
      expect(download).toHaveBeenCalledTimes(1);
      expect(blob.arrayBuffer).not.toHaveBeenCalled();
      expect(bookUpdates[0]).toMatchObject({ status: "failed", error_message: BOOK_MAX_SIZE_MESSAGE });
    }
  });

  it("opens a file inside the owner's folder that is exactly at the limit", async () => {
    const blob = { size: BOOK_MAX_BYTES, arrayBuffer: vi.fn(async () => new ArrayBuffer(8)) };
    const { supabase, download, bookUpdates } = makeSupabase({ file_path: `${OWNER}/ok.pdf`, file_size_bytes: BOOK_MAX_BYTES }, blob);
    const { STAGE_HANDLERS } = await import("../worker-stages");

    await STAGE_HANDLERS.chunking!(ctxFor(supabase)).catch(() => undefined); // what happens to an empty fake PDF afterwards is not this test's concern
    expect(download).toHaveBeenCalledWith(`${OWNER}/ok.pdf`);
    expect(blob.arrayBuffer).toHaveBeenCalledTimes(1);
    expect(bookUpdates.filter((u) => u.error_message === BOOK_MAX_SIZE_MESSAGE)).toHaveLength(0);
  });
});
