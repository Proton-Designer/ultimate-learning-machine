import { describe, it, expect, vi, beforeEach } from "vitest";
import { BOOK_MAX_BYTES, BOOK_MAX_SIZE_MESSAGE } from "@/lib/self-mastery/book-upload-limits";
import { EMPTY_DOCUMENT_MESSAGE, NOT_TEXT_MESSAGE, UNREADABLE_DOCUMENT_MESSAGE } from "../failure-messages";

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

/** What the fake Storage reports about the stored object (its metadata), separate from the bytes `download` hands back. */
type StoredMeta = { size?: number | null; mimetype?: string | null; missing?: boolean; error?: string };

function makeSupabase(
  book: { file_path: string; file_size_bytes?: number | null },
  blob: { size: number; arrayBuffer: () => Promise<ArrayBuffer> },
  stored: StoredMeta = {},
) {
  const bookUpdates: Record<string, unknown>[] = [];
  const download = vi.fn(async () => ({ data: blob, error: null }));
  const list = vi.fn(async (_folder: string, opts?: { search?: string }) => {
    if (stored.error) return { data: null, error: { message: stored.error } };
    if (stored.missing) return { data: [], error: null };
    const name = book.file_path.slice(book.file_path.lastIndexOf("/") + 1);
    const metadata: Record<string, unknown> = {};
    if (stored.size !== null) metadata.size = stored.size ?? 10;
    if (stored.mimetype !== null) metadata.mimetype = stored.mimetype ?? "application/pdf";
    void opts;
    return { data: [{ name, metadata }], error: null };
  });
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
  return { bookUpdates, download, list, supabase: { from: (t: string) => chain(t), storage: { from: () => ({ download, list }) } } };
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

  it("refuses, before reading its bytes, a downloaded file over the limit even when the recorded size AND Storage's metadata say it is small (a second wall)", async () => {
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
    const { supabase, download, bookUpdates } = makeSupabase({ file_path: `${OWNER}/ok.pdf`, file_size_bytes: BOOK_MAX_BYTES }, blob, { size: BOOK_MAX_BYTES });
    const { STAGE_HANDLERS } = await import("../worker-stages");

    await STAGE_HANDLERS.chunking!(ctxFor(supabase)).catch(() => undefined); // what happens to an empty fake PDF afterwards is not this test's concern
    expect(download).toHaveBeenCalledWith(`${OWNER}/ok.pdf`);
    expect(blob.arrayBuffer).toHaveBeenCalledTimes(1);
    expect(bookUpdates.filter((u) => u.error_message === BOOK_MAX_SIZE_MESSAGE)).toHaveLength(0);
  });

  // ---- the REAL size and type come from Storage's own metadata, read without downloading (the recorded size is only a cheap first look) ----
  it("refuses, without downloading, a file Storage says is over the limit even when the recorded size is missing or small", async () => {
    for (const recorded of [null, 5]) {
      vi.resetModules();
      const blob = smallBlob();
      const { supabase, download, list, bookUpdates } = makeSupabase({ file_path: `${OWNER}/big.pdf`, file_size_bytes: recorded }, blob, { size: BOOK_MAX_BYTES + 1 });
      const { STAGE_HANDLERS } = await import("../worker-stages");

      const result = await STAGE_HANDLERS.chunking!(ctxFor(supabase));

      expect(result.nextStage).toBe("failed");
      expect(list).toHaveBeenCalledWith(OWNER, expect.objectContaining({ search: "big.pdf" }));
      expect(download).not.toHaveBeenCalled();
      expect(bookUpdates[0]).toMatchObject({ status: "failed", error_message: BOOK_MAX_SIZE_MESSAGE });
    }
  });

  it("looks the file up only inside the owner's folder, and never for a path outside it", async () => {
    const blob = smallBlob();
    const { supabase, list } = makeSupabase({ file_path: `${OTHER}/book.pdf` }, blob);
    const { STAGE_HANDLERS } = await import("../worker-stages");
    await STAGE_HANDLERS.chunking!(ctxFor(supabase));
    expect(list).not.toHaveBeenCalled();
  });

  it("fails the book, without downloading, when Storage has no such object, or reports no size", async () => {
    for (const stored of [{ missing: true }, { size: null }] as StoredMeta[]) {
      vi.resetModules();
      const blob = smallBlob();
      const { supabase, download, bookUpdates } = makeSupabase({ file_path: `${OWNER}/gone.pdf` }, blob, stored);
      const { STAGE_HANDLERS } = await import("../worker-stages");
      const result = await STAGE_HANDLERS.chunking!(ctxFor(supabase));
      expect(result.nextStage).toBe("failed");
      expect(download).not.toHaveBeenCalled();
      expect(bookUpdates[0]).toMatchObject({ status: "failed", error_message: UNREADABLE_DOCUMENT_MESSAGE });
    }
  });

  it("fails an empty (zero-byte) stored file with the empty-file message, without downloading", async () => {
    const blob = smallBlob();
    const { supabase, download, bookUpdates } = makeSupabase({ file_path: `${OWNER}/empty.pdf` }, blob, { size: 0 });
    const { STAGE_HANDLERS } = await import("../worker-stages");
    const result = await STAGE_HANDLERS.chunking!(ctxFor(supabase));
    expect(result.nextStage).toBe("failed");
    expect(download).not.toHaveBeenCalled();
    expect(bookUpdates[0]).toMatchObject({ status: "failed", error_message: EMPTY_DOCUMENT_MESSAGE });
  });

  it.each([
    ["x.pdf", "text/html"],
    ["x.pdf", null],
    ["x.epub", "application/pdf"],
    ["x.txt", "application/zip"],
    ["x.md", "application/octet-stream"],
  ])("refuses %s when Storage reports the type %s, without downloading", async (file, mimetype) => {
    const blob = smallBlob();
    const { supabase, download, bookUpdates } = makeSupabase({ file_path: `${OWNER}/${file}` }, blob, { mimetype });
    const { STAGE_HANDLERS } = await import("../worker-stages");
    const result = await STAGE_HANDLERS.chunking!(ctxFor(supabase));
    expect(result.nextStage).toBe("failed");
    expect(download).not.toHaveBeenCalled();
    expect(bookUpdates[0]).toMatchObject({ status: "failed", error_message: NOT_TEXT_MESSAGE });
  });

  it("does not fail the book (it throws, so the step is retried) when Storage cannot be asked", async () => {
    const blob = smallBlob();
    const { supabase, download, bookUpdates } = makeSupabase({ file_path: `${OWNER}/ok.pdf` }, blob, { error: "storage is down" });
    const { STAGE_HANDLERS } = await import("../worker-stages");
    await expect(STAGE_HANDLERS.chunking!(ctxFor(supabase))).rejects.toThrow(/could not read the stored file's details/);
    expect(download).not.toHaveBeenCalled();
    expect(bookUpdates).toHaveLength(0);
  });

  it("accepts the types Storage reports for each kind (pdf, epub, txt, md as markdown or plain text)", async () => {
    for (const [file, mimetype] of [["a.pdf", "application/pdf"], ["a.epub", "application/epub+zip"], ["a.txt", "text/plain"], ["a.md", "text/markdown"], ["a.md", "text/plain"]] as const) {
      vi.resetModules();
      const blob = smallBlob();
      const { supabase, download } = makeSupabase({ file_path: `${OWNER}/${file}` }, blob, { mimetype });
      const { STAGE_HANDLERS } = await import("../worker-stages");
      await STAGE_HANDLERS.chunking!(ctxFor(supabase)).catch(() => undefined);
      expect(download, `${file} as ${mimetype}`).toHaveBeenCalledTimes(1);
    }
  });
});
