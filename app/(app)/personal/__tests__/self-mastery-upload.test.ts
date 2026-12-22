import { beforeEach, describe, expect, it, vi } from "vitest";
import { BOOK_MAX_BYTES, BOOK_MAX_SIZE_MESSAGE } from "@/lib/self-mastery/book-upload-limits";
import { NO_KEY_MESSAGE } from "@/lib/self-mastery/ingestion/failure-messages";
import { EMPTY_FILE_MESSAGE, GENERIC_UPLOAD_ERROR, UNSUPPORTED_BOOK_TYPE_MESSAGE, UPLOAD_NOT_FOUND_MESSAGE } from "@/lib/self-mastery/upload-sources";
import { INGESTION_UNAVAILABLE_MESSAGE } from "@/lib/self-mastery/ingestion-availability";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const BOOK = "33333333-3333-4333-8333-333333333333";

// ---- fakes: one place that records every table call and every storage call -------------------------------------------------------
type Call = { op: "select" | "insert" | "update" | "delete"; values?: Record<string, unknown>; filters: Record<string, unknown> };
let calls: Record<string, Call[]>;
let bookRow: { id: string; status: string; file_path?: string | null } | null;
let insertBookErrorCode: string | undefined;
let insertBookError: boolean;
let jobInsertError: boolean;
/** The job row the database holds for the book (what a lookup finds). A refused insert whose first try really landed leaves one. */
let jobRow: { book_id: string } | null;
let jobInsertErrorCode: string | undefined;
let jobLookupFails: boolean;
/** Successive book lookups (each lookup takes the next one); empty = always bookRow. Lets a test change what is there between two looks. */
let bookLooks: Array<typeof bookRow>;
/** The conditional status change reaches no row (the book is no longer 'uploading': a slower first try or the worker got there first). */
let updateReachesNothing: boolean;
/** The removal of a refused upload fails: the file removal answers an error, the row delete answers an error, or the file removal throws. */
let removeFileFails: boolean;
let deleteRowFails: boolean;
let removeFileThrows: boolean;
let jobInsertLands: boolean; // the insert returns an error although the row was written (the answer was lost)
let stored: { status: "found"; size: number | null; mimetype: string | null } | { status: "missing" } | { status: "error"; message: string };
let signError: boolean;
let sniffBytes: number[] | null; // what the ranged read of the stored file returns (null = cannot be fetched)
let ingestionAvailable: boolean;
let keyUsable: boolean;
let agentConnected: boolean;
const removeMock = vi.fn(async (..._a: unknown[]) => {
  if (removeFileThrows) throw new Error("storage down");
  return { data: null, error: removeFileFails ? { message: "storage refused" } : null };
});
const createSignedUploadUrlMock = vi.fn(async (..._a: unknown[]) => (signError ? { data: null, error: { message: "no" } } : { data: { token: "tok" }, error: null }));
const requireUserMock = vi.fn();

function tableFake(table: string) {
  const call: Call = { op: "update", filters: {} };
  const record = () => (calls[table] ??= []).push(call);
  const c: Record<string, unknown> = {};
  c.select = vi.fn(() => c);
  c.returns = vi.fn(() => c);
  c.eq = vi.fn((k: string, v: unknown) => {
    call.filters[k] = v;
    return c;
  });
  c.insert = vi.fn((values: Record<string, unknown>) => {
    call.op = "insert";
    call.values = values;
    record();
    if (table === "books") return { select: () => ({ single: () => ({ returns: async () => (insertBookError ? { data: null, error: { message: "x", code: insertBookErrorCode } } : { data: { id: BOOK }, error: null }) }) }) };
    if (table === "ingestion_jobs") {
      if (jobRow) return Promise.resolve({ error: { message: "duplicate key value violates unique constraint", code: "23505" } });
      if (jobInsertError) {
        if (jobInsertLands) jobRow = { book_id: BOOK };
        return Promise.resolve({ error: { message: "x", code: jobInsertErrorCode } });
      }
      jobRow = { book_id: BOOK };
    }
    return Promise.resolve({ error: null });
  });
  c.update = vi.fn((values: Record<string, unknown>) => {
    call.op = "update";
    call.values = values;
    record();
    return c;
  });
  c.delete = vi.fn(() => {
    call.op = "delete";
    record();
    return c;
  });
  c.maybeSingle = vi.fn(() => {
    call.op = "select";
    record();
    return c;
  });
  c.then = (resolve: (v: unknown) => void) => resolve(table === "books" && call.op === "delete" && deleteRowFails ? { data: null, error: { message: "delete refused" } } : table === "books" && call.op === "update" ? { data: updateReachesNothing ? [] : [{ id: BOOK }], error: null } : table === "ingestion_jobs" && jobLookupFails ? { data: null, error: { message: "lookup failed" } } : { data: table === "books" ? (bookLooks.length ? bookLooks.shift() : bookRow) : table === "ingestion_jobs" ? jobRow : null, error: null });
  return c;
}

vi.mock("@/lib/self-mastery/untyped-from", () => ({ untypedFrom: (_client: unknown, table: string) => tableFake(table) }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: (...a: unknown[]) => requireUserMock(...a) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/self-mastery/ingestion-availability", () => ({
  isIngestionAvailable: async () => ingestionAvailable,
  INGESTION_UNAVAILABLE_MESSAGE: "Adding books isn't available right now: the service that turns a file into lessons isn't running. Please try again later.",
}));
vi.mock("@/lib/ai/gateway", () => ({ hasUsableIngestionKey: async () => ({ usable: keyUsable, providerLabel: "X" }) }));
vi.mock("@/lib/agent-jobs/core", () => ({ hasAgentConnector: async () => agentConnected }));
vi.mock("@/lib/agent-jobs/route", () => ({ routeAiRequest: async () => "inline" }));
vi.mock("@/lib/self-mastery/stored-object", () => ({ readStoredObjectInfo: async () => stored }));

const supabase = {
  from: (table: string) => tableFake(table),
  storage: {
    from: () => ({
      createSignedUploadUrl: (...a: unknown[]) => createSignedUploadUrlMock(...a),
      remove: (...a: unknown[]) => removeMock(...a),
      createSignedUrl: async () => (sniffBytes === null ? { data: null, error: { message: "no" } } : { data: { signedUrl: "https://storage.invalid/x" }, error: null }),
    }),
  },
};

beforeEach(() => {
  calls = {};
  bookRow = { id: BOOK, status: "uploading" };
  insertBookError = false;
  insertBookErrorCode = undefined;
  jobInsertError = false;
  jobRow = null;
  jobInsertErrorCode = undefined;
  jobInsertLands = false;
  jobLookupFails = false;
  bookLooks = [];
  updateReachesNothing = false;
  removeFileFails = false;
  deleteRowFails = false;
  removeFileThrows = false;
  stored = { status: "found", size: 1000, mimetype: "application/pdf" };
  signError = false;
  sniffBytes = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
  ingestionAvailable = true;
  keyUsable = true;
  agentConnected = false;
  removeMock.mockClear();
  createSignedUploadUrlMock.mockClear();
  requireUserMock.mockReset().mockResolvedValue({ supabase, userId: USER });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, arrayBuffer: async () => new Uint8Array(sniffBytes ?? []).buffer })));
});

const actions = () => import("../self-mastery-actions");
/** The changes made to a table (inserts, updates, deletes), not the lookups. */
const writes = (table: string) => (calls[table] ?? []).filter((c) => c.op !== "select");
const ALL_PATHS = ["pdf", "epub", "txt", "md"].map((e) => `${USER}/${BOOK}.${e}`);

describe("prepareBookUpload: the server chooses everything that matters", () => {
  it("chooses the storage path itself, from the session's user id and the new book's id, whatever the browser's file name says", async () => {
    const { prepareBookUpload } = await actions();
    for (const filename of ["book.pdf", "../../" + OTHER + "/evil.pdf", `${OTHER}/x.pdf`, "a/b\\c.PDF"]) {
      createSignedUploadUrlMock.mockClear();
      const r = await prepareBookUpload("A title", "", "standard", 1234, filename);
      expect(r).toEqual({ ok: true, bookId: BOOK, path: `${USER}/${BOOK}.pdf`, token: "tok", contentType: "application/pdf" });
      expect(createSignedUploadUrlMock).toHaveBeenCalledWith(`${USER}/${BOOK}.pdf`);
    }
  });

  it("names the content type and the stored extension itself (EPUB, text, Markdown), never from the browser", async () => {
    const { prepareBookUpload } = await actions();
    expect(await prepareBookUpload("t", "", "standard", 10, "x.epub")).toMatchObject({ path: `${USER}/${BOOK}.epub`, contentType: "application/epub+zip" });
    expect(await prepareBookUpload("t", "", "standard", 10, "x.TXT")).toMatchObject({ path: `${USER}/${BOOK}.txt`, contentType: "text/plain" });
    expect(await prepareBookUpload("t", "", "standard", 10, "x.markdown")).toMatchObject({ path: `${USER}/${BOOK}.md`, contentType: "text/markdown" });
  });

  it("creates the book as the signed-in person, 'uploading', and never stores the size the browser reported", async () => {
    const { prepareBookUpload } = await actions();
    await prepareBookUpload("  A title  ", " An author ", "batch", 777, "x.pdf");
    const insert = calls.books!.find((c) => c.op === "insert")!;
    expect(insert.values).toMatchObject({ user_id: USER, title: "A title", author: "An author", status: "uploading", ingestion_mode: "batch", reader_source: "pdf" });
    expect(insert.values).not.toHaveProperty("file_size_bytes");
    expect(insert.values).not.toHaveProperty("file_path");
  });

  it.each([
    ["a file type we do not read", "notes.docx", 10, "A title", UNSUPPORTED_BOOK_TYPE_MESSAGE],
    ["a name with no extension", "book", 10, "A title", UNSUPPORTED_BOOK_TYPE_MESSAGE],
    ["an empty file", "x.pdf", 0, "A title", EMPTY_FILE_MESSAGE],
    ["a file over the limit", "x.pdf", BOOK_MAX_BYTES + 1, "A title", BOOK_MAX_SIZE_MESSAGE],
    ["no title", "x.pdf", 10, "   ", "Give this book a title."],
  ])("refuses %s, creating nothing", async (_n, filename, size, title, message) => {
    const { prepareBookUpload } = await actions();
    expect(await prepareBookUpload(title as string, "", "standard", size as number, filename as string)).toEqual({ ok: false, message });
    expect(writes("books")).toHaveLength(0);
    expect(createSignedUploadUrlMock).not.toHaveBeenCalled();
  });

  it("refuses, creating nothing, while book processing is not running (the server decides, not the hidden button)", async () => {
    ingestionAvailable = false;
    const { prepareBookUpload } = await actions();
    expect(await prepareBookUpload("t", "", "standard", 10, "x.pdf")).toEqual({ ok: false, message: INGESTION_UNAVAILABLE_MESSAGE });
    expect(writes("books")).toHaveLength(0);
  });

  it("takes the new book row back out when the signed address cannot be made (no orphan row)", async () => {
    signError = true;
    const { prepareBookUpload } = await actions();
    expect(await prepareBookUpload("t", "", "standard", 10, "x.pdf")).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    expect(calls.books!.some((c) => c.op === "delete" && c.filters.id === BOOK)).toBe(true);
  });
});

describe("finalizeBookUpload: Storage says what was really stored", () => {
  const goodPath = `${USER}/${BOOK}.pdf`;

  it.each([
    ["another user's folder", `${OTHER}/${BOOK}.pdf`],
    ["another book id", `${USER}/99999999-9999-4999-8999-999999999999.pdf`],
    ["a parent segment", `${USER}/../${OTHER}/${BOOK}.pdf`],
    ["an extension we do not read", `${USER}/${BOOK}.exe`],
    ["no folder", `${BOOK}.pdf`],
  ])("refuses %s without touching Storage or the book", async (_n, path) => {
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, path)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    expect(removeMock).not.toHaveBeenCalled();
    expect(writes("books")).toHaveLength(0);
  });

  it("refuses a book that is not (or no longer) 'uploading', changing nothing", async () => {
    bookRow = { id: BOOK, status: "processing" };
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    expect(writes("books")).toHaveLength(0);
    expect(removeMock).not.toHaveBeenCalled();
  });

  it("removes the file and the row when Storage's REAL size is over the limit, whatever the browser claimed", async () => {
    stored = { status: "found", size: BOOK_MAX_BYTES + 1, mimetype: "application/pdf" };
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: BOOK_MAX_SIZE_MESSAGE, removed: true });
    expect(removeMock).toHaveBeenCalledWith(ALL_PATHS);
    expect(calls.books!.some((c) => c.op === "delete" && c.filters.id === BOOK)).toBe(true);
    expect(writes("ingestion_jobs")).toHaveLength(0);
  });

  it("accepts a file exactly at the limit", async () => {
    stored = { status: "found", size: BOOK_MAX_BYTES, mimetype: "application/pdf" };
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
  });

  it.each([
    ["Storage reports a type this extension may not have", { status: "found", size: 10, mimetype: "text/html" }, UNSUPPORTED_BOOK_TYPE_MESSAGE],
    ["Storage reports no type", { status: "found", size: 10, mimetype: null }, UNSUPPORTED_BOOK_TYPE_MESSAGE],
    ["Storage reports no size", { status: "found", size: null, mimetype: "application/pdf" }, EMPTY_FILE_MESSAGE],
    ["the stored file is empty", { status: "found", size: 0, mimetype: "application/pdf" }, EMPTY_FILE_MESSAGE],
  ] as const)("removes the file and the row when %s", async (_n, s, message) => {
    stored = s as typeof stored;
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message, removed: true });
    expect(removeMock).toHaveBeenCalledWith(ALL_PATHS);
    expect(calls.books!.some((c) => c.op === "delete")).toBe(true);
  });

  it("removes a file whose first bytes are not what its extension says (an HTML page renamed .pdf)", async () => {
    sniffBytes = Array.from(new TextEncoder().encode("<html><body>nope"));
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toMatchObject({ ok: false, message: expect.stringMatching(/isn't a valid PDF/) });
    expect(removeMock).toHaveBeenCalledWith(ALL_PATHS);
    expect(calls.books!.some((c) => c.op === "delete")).toBe(true);
  });

  it("tells the person when the upload is not found in Storage (cut off), keeping the row for the cancel step", async () => {
    stored = { status: "missing" };
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: UPLOAD_NOT_FOUND_MESSAGE });
  });

  it("does not delete anything when Storage itself cannot be asked", async () => {
    stored = { status: "error", message: "storage is down" };
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    expect(removeMock).not.toHaveBeenCalled();
    expect(writes("books")).toHaveLength(0);
  });

  it("queues the book for processing with the REAL size from Storage and the path the server computed", async () => {
    stored = { status: "found", size: 4321, mimetype: "application/pdf" };
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    const update = calls.books!.find((c) => c.op === "update")!;
    expect(update.values).toEqual({ file_path: goodPath, status: "processing", file_size_bytes: 4321 });
    expect(calls.ingestion_jobs![0]!.values).toEqual({ book_id: BOOK, user_id: USER, stage: "queued" });
  });

  it("with no AI key and no connected agent, keeps the book and its file, marks it failed with the no-key message, and queues NO job", async () => {
    keyUsable = false;
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    expect(calls.books!.find((c) => c.op === "update")!.values).toMatchObject({ status: "failed", error_message: NO_KEY_MESSAGE, file_path: goodPath });
    expect(writes("ingestion_jobs")).toHaveLength(0);
    expect(removeMock).not.toHaveBeenCalled();
  });

  it("with no AI key but a connected agent, queues the book as usual", async () => {
    keyUsable = false;
    agentConnected = true;
    const { finalizeBookUpload } = await actions();
    await finalizeBookUpload(BOOK, goodPath);
    expect(calls.ingestion_jobs).toHaveLength(1);
  });

  it("NEVER deletes the file or the book after an unclear answer from the job insert; the book stays and a retry can finish it (15d point 3)", async () => {
    jobInsertError = true;
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    expect(removeMock).not.toHaveBeenCalled();
    expect((calls.books ?? []).some((c) => c.op === "delete")).toBe(false);
  });

  it("3a: the job insert went through but its answer was lost: the lookup finds the job, so it counts as done and nothing is deleted", async () => {
    jobInsertError = true;
    jobInsertLands = true;
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    expect(removeMock).not.toHaveBeenCalled();
    expect((calls.books ?? []).some((c) => c.op === "delete")).toBe(false);
  });

  it("3b: a second finalize at the same moment gets 'already exists' (one job per book): that is done, not a reason to delete", async () => {
    jobRow = { book_id: BOOK };
    jobInsertErrorCode = "23505";
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    expect(removeMock).not.toHaveBeenCalled();
    expect((calls.books ?? []).some((c) => c.op === "delete")).toBe(false);
  });

  it("3b: 'already exists' is proof enough: it counts as done even if the look-up that would confirm it fails", async () => {
    jobRow = { book_id: BOOK };
    jobLookupFails = true;
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    expect(removeMock).not.toHaveBeenCalled();
  });

  it("3c: the status change went through but its answer was lost, so the book is 'processing' with NO job: a retry makes the job", async () => {
    bookRow = { id: BOOK, status: "processing", file_path: goodPath };
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    expect(jobRow).toEqual({ book_id: BOOK });
    expect(writes("ingestion_jobs")).toHaveLength(1);
    expect(writes("books")).toHaveLength(0); // the book itself is not touched again
  });

  it("3c: a retry for a 'processing' book that already has its job queues nothing new", async () => {
    bookRow = { id: BOOK, status: "processing", file_path: goodPath };
    jobRow = { book_id: BOOK };
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    expect(removeMock).not.toHaveBeenCalled();
  });

  it("3c: and if that retry cannot tell whether the job exists, it says so and still deletes nothing", async () => {
    bookRow = { id: BOOK, status: "processing", file_path: goodPath };
    jobInsertError = true;
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    expect(removeMock).not.toHaveBeenCalled();
    expect((calls.books ?? []).some((c) => c.op === "delete")).toBe(false);
  });

  it.each(["ready", "failed"])("3d: a book that is already '%s' from this same file (the worker moved it on) is reported as done on a retry, with no writes", async (status) => {
    bookRow = { id: BOOK, status, file_path: goodPath };
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    expect(writes("ingestion_jobs")).toHaveLength(0);
    expect(writes("books")).toHaveLength(0);
    expect(removeMock).not.toHaveBeenCalled();
  });

  it("3d: a book past 'uploading' from a DIFFERENT file is still refused", async () => {
    bookRow = { id: BOOK, status: "ready", file_path: `${USER}/${BOOK}.epub` };
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
  });
});

describe("cancelBookUpload", () => {
  it("removes the file (every extension it could have been stored under) and the row of a book still 'uploading'", async () => {
    const { cancelBookUpload } = await actions();
    await cancelBookUpload(BOOK);
    expect(removeMock).toHaveBeenCalledWith(ALL_PATHS);
    expect(calls.books!.find((c) => c.op === "delete")!.filters).toMatchObject({ id: BOOK });
  });

  it("only looks at the caller's own book (the lookup is limited to the session's user id and the book id)", async () => {
    const { cancelBookUpload } = await actions();
    await cancelBookUpload(BOOK);
    expect(calls.books!.find((c) => c.op === "select")!.filters).toEqual({ id: BOOK, user_id: USER });
  });

  it("leaves a book that already moved on alone", async () => {
    bookRow = { id: BOOK, status: "processing" };
    const { cancelBookUpload } = await actions();
    await cancelBookUpload(BOOK);
    expect(removeMock).not.toHaveBeenCalled();
    expect(writes("books")).toHaveLength(0);
  });

  it("does nothing for a book that is not the caller's (no row found)", async () => {
    bookRow = null;
    const { cancelBookUpload } = await actions();
    await cancelBookUpload(BOOK);
    expect(removeMock).not.toHaveBeenCalled();
  });
});

describe("every action checks the session first", () => {
  it("rejects, and does nothing else, when there is no signed-in person", async () => {
    requireUserMock.mockRejectedValue(new Error("Not authenticated"));
    const a = await actions();
    await expect(a.prepareBookUpload("t", "", "standard", 10, "x.pdf")).rejects.toThrow("Not authenticated");
    await expect(a.finalizeBookUpload(BOOK, `${USER}/${BOOK}.pdf`)).rejects.toThrow("Not authenticated");
    await expect(a.cancelBookUpload(BOOK)).rejects.toThrow("Not authenticated");
    await expect(a.getBookProcessingRoute()).rejects.toThrow("Not authenticated");
    expect(removeMock).not.toHaveBeenCalled();
    expect(createSignedUploadUrlMock).not.toHaveBeenCalled();
    expect(calls).toEqual({});
  });
});


describe("one attempt can never make two books (P8: a retry after no answer)", () => {
  const ATTEMPT = "44444444-4444-4444-8444-444444444444";

  it("makes the book with the attempt's id when it is a real id, and ignores anything else", async () => {
    const { prepareBookUpload } = await actions();
    await prepareBookUpload("T", "A", "standard", 1000, "x.pdf", ATTEMPT);
    expect(writes("books")[0].values?.id).toBe(ATTEMPT);
    expect(createSignedUploadUrlMock).toHaveBeenCalledWith(`${USER}/${BOOK}.pdf`); // a first try needs no overwrite permission
    calls = {};
    await prepareBookUpload("T", "A", "standard", 1000, "x.pdf", "not-a-uuid");
    expect(writes("books")[0].values).not.toHaveProperty("id");
    calls = {};
    await prepareBookUpload("T", "A", "standard", 1000, "x.pdf");
    expect(writes("books")[0].values).not.toHaveProperty("id");
  });

  it("a retry of the same attempt whose first try already made the book reuses that book and hands out a fresh upload address (no second book)", async () => {
    const { prepareBookUpload } = await actions();
    insertBookError = true;
    insertBookErrorCode = "23505";
    bookRow = { id: ATTEMPT, status: "uploading" };
    const r = await prepareBookUpload("T", "A", "standard", 1000, "x.pdf", ATTEMPT);
    expect(r).toMatchObject({ ok: true, bookId: ATTEMPT, path: `${USER}/${ATTEMPT}.pdf`, token: "tok" });
    expect(createSignedUploadUrlMock).toHaveBeenCalledWith(`${USER}/${ATTEMPT}.pdf`, { upsert: true }); // 15d point 7: a retry may upload the same path again
    expect(writes("books")).toHaveLength(1); // the one refused insert; no second row, no delete
    expect(writes("books").every((c) => c.op === "insert")).toBe(true);
  });

  it("looks the earlier book up by the caller's own id, so it can never take over somebody else's row", async () => {
    const { prepareBookUpload } = await actions();
    insertBookError = true;
    insertBookErrorCode = "23505";
    bookRow = { id: ATTEMPT, status: "uploading" };
    await prepareBookUpload("T", "A", "standard", 1000, "x.pdf", ATTEMPT);
    const lookup = (calls.books ?? []).find((c) => c.op === "select");
    expect(lookup?.filters).toMatchObject({ id: ATTEMPT, user_id: USER });
  });

  it("refuses when the id is taken by a book that is not an upload in progress, or when the lookup finds nothing (RLS hides another person's row)", async () => {
    const { prepareBookUpload } = await actions();
    insertBookError = true;
    insertBookErrorCode = "23505";
    bookRow = { id: ATTEMPT, status: "processing" };
    expect(await prepareBookUpload("T", "A", "standard", 1000, "x.pdf", ATTEMPT)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    bookRow = null;
    expect(await prepareBookUpload("T", "A", "standard", 1000, "x.pdf", ATTEMPT)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
  });

  it("any other insert failure is still just an error (only a duplicate id means 'same attempt')", async () => {
    const { prepareBookUpload } = await actions();
    insertBookError = true;
    insertBookErrorCode = "42501";
    expect(await prepareBookUpload("T", "A", "standard", 1000, "x.pdf", ATTEMPT)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    insertBookErrorCode = "23505";
    expect(await prepareBookUpload("T", "A", "standard", 1000, "x.pdf")).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
  });

  it("finalizing twice for the same file is done, not an error, and queues no second job", async () => {
    const { finalizeBookUpload } = await actions();
    bookRow = { id: BOOK, status: "processing", file_path: `${USER}/${BOOK}.pdf` };
    jobRow = { book_id: BOOK }; // the first try made it
    expect(await finalizeBookUpload(BOOK, `${USER}/${BOOK}.pdf`)).toEqual({ ok: true, bookId: BOOK });
    expect(jobRow).toEqual({ book_id: BOOK });
    expect(writes("books")).toHaveLength(0);
  });

  it("a book that is 'processing' from a DIFFERENT file, or in another state, is still refused", async () => {
    const { finalizeBookUpload } = await actions();
    bookRow = { id: BOOK, status: "processing", file_path: `${USER}/${BOOK}.epub` };
    expect(await finalizeBookUpload(BOOK, `${USER}/${BOOK}.pdf`)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    bookRow = { id: BOOK, status: "failed", file_path: `${USER}/${BOOK}.epub` };
    expect(await finalizeBookUpload(BOOK, `${USER}/${BOOK}.pdf`)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    bookRow = { id: BOOK, status: "deleted", file_path: null };
    expect(await finalizeBookUpload(BOOK, `${USER}/${BOOK}.pdf`)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
  });
});

describe("finalizeBookUpload changes a book's status only while it is still 'uploading' (15d r2 point 2)", () => {
  const goodPath = `${USER}/${BOOK}.pdf`;
  const statusFilter = (n: number) => writes("books").filter((c) => c.op === "update")[n]?.filters;

  it("the move to 'processing' is conditional on status 'uploading' (and on the caller's own book), so a slow first try cannot pull a finished book back", async () => {
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    expect(statusFilter(0)).toMatchObject({ id: BOOK, user_id: USER, status: "uploading" });
  });

  it("the move to 'failed' (no usable key) is conditional the same way", async () => {
    keyUsable = false;
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    expect(statusFilter(0)).toMatchObject({ id: BOOK, user_id: USER, status: "uploading" });
  });

  it("when no row changed because the other try already made the book 'ready' from this file: looks again and answers done, writing no job and deleting nothing", async () => {
    updateReachesNothing = true;
    bookLooks = [{ id: BOOK, status: "uploading", file_path: null }, { id: BOOK, status: "ready", file_path: goodPath }];
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    expect(writes("ingestion_jobs")).toHaveLength(0);
    expect(removeMock).not.toHaveBeenCalled();
  });

  it("the same when the no-key move to 'failed' reached no row", async () => {
    keyUsable = false;
    updateReachesNothing = true;
    bookLooks = [{ id: BOOK, status: "uploading", file_path: null }, { id: BOOK, status: "ready", file_path: goodPath }];
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    expect(writes("ingestion_jobs")).toHaveLength(0);
  });

  it("the second look is scoped to the caller's own book (id and user), like the first", async () => {
    updateReachesNothing = true;
    bookLooks = [{ id: BOOK, status: "uploading", file_path: null }, { id: BOOK, status: "ready", file_path: goodPath }];
    const { finalizeBookUpload } = await actions();
    await finalizeBookUpload(BOOK, goodPath);
    const looks = (calls.books ?? []).filter((c) => c.op === "select");
    expect(looks).toHaveLength(2);
    for (const look of looks) expect(look.filters).toEqual({ id: BOOK, user_id: USER });
  });

  it("the no-key move that reached no row also answers an error when the book is gone or from another file (never a plain ok)", async () => {
    keyUsable = false;
    updateReachesNothing = true;
    for (const second of [null, { id: BOOK, status: "ready", file_path: `${USER}/${BOOK}.epub` }]) {
      bookLooks = [{ id: BOOK, status: "uploading", file_path: null }, second];
      const { finalizeBookUpload } = await actions();
      expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    }
  });

  it("when no row changed and the book is 'processing' from this file, the answer is done and the job is made if it is missing", async () => {
    updateReachesNothing = true;
    bookLooks = [{ id: BOOK, status: "uploading", file_path: null }, { id: BOOK, status: "processing", file_path: goodPath }];
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: true, bookId: BOOK });
    expect(jobRow).toEqual({ book_id: BOOK });
  });

  it("when no row changed and the book is something else (gone, another file, or still 'uploading'), it is an error, and nothing is deleted", async () => {
    updateReachesNothing = true;
    for (const second of [null, { id: BOOK, status: "ready", file_path: `${USER}/${BOOK}.epub` }, { id: BOOK, status: "uploading", file_path: null }]) {
      bookLooks = [{ id: BOOK, status: "uploading", file_path: null }, second];
      const { finalizeBookUpload } = await actions();
      expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    }
    expect(removeMock).not.toHaveBeenCalled();
    expect(writes("books").filter((c) => c.op === "delete")).toHaveLength(0);
  });
});

describe("a refusal the server is SURE of says the book is gone, so the screen starts fresh (15d r2 point 5)", () => {
  const goodPath = `${USER}/${BOOK}.pdf`;
  it.each([
    ["an empty file", () => { stored = { status: "found", size: 0, mimetype: "application/pdf" }; }, EMPTY_FILE_MESSAGE],
    ["a file that is too big", () => { stored = { status: "found", size: BOOK_MAX_BYTES + 1, mimetype: "application/pdf" }; }, BOOK_MAX_SIZE_MESSAGE],
    ["the wrong stored type", () => { stored = { status: "found", size: 1000, mimetype: "image/png" }; }, UNSUPPORTED_BOOK_TYPE_MESSAGE],
    ["a damaged file", () => { sniffBytes = [0x00, 0x01, 0x02, 0x03]; }, expect.stringMatching(/isn't a valid PDF/)],
  ])("%s: the server removed it and says so (removed: true)", async (_n, setup, message) => {
    setup();
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message, removed: true });
    expect(removeMock).toHaveBeenCalled();
  });

  it("an UNCLEAR failure (storage error, file not found yet, job unknown) does NOT say removed", async () => {
    const { finalizeBookUpload } = await actions();
    stored = { status: "error", message: "x" };
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
    stored = { status: "missing" };
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: UPLOAD_NOT_FOUND_MESSAGE });
    stored = { status: "found", size: 1000, mimetype: "application/pdf" };
    jobInsertError = true;
    jobLookupFails = true;
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: GENERIC_UPLOAD_ERROR });
  });

describe("15g: removed: true only when the removal really worked", () => {
  const goodPath = `${USER}/${BOOK}.pdf`;
  const refused = () => {
    stored = { status: "found", size: 0, mimetype: "application/pdf" }; // an empty file: a sure refusal
  };
  it("file and row both removed: removed: true", async () => {
    refused();
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: EMPTY_FILE_MESSAGE, removed: true });
  });
  it.each([
    ["the file removal answers an error", () => { removeFileFails = true; }],
    ["the file removal throws", () => { removeFileThrows = true; }],
    ["the row delete answers an error", () => { deleteRowFails = true; }],
  ])("%s: the same message, but NOT removed (the screen keeps the attempt, the book may still exist)", async (_n, breakIt) => {
    refused();
    breakIt();
    const { finalizeBookUpload } = await actions();
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: EMPTY_FILE_MESSAGE });
  });
  it("the other sure refusals (too big, wrong type, damaged) follow the same rule", async () => {
    const { finalizeBookUpload } = await actions();
    stored = { status: "found", size: BOOK_MAX_BYTES + 1, mimetype: "application/pdf" };
    deleteRowFails = true;
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: BOOK_MAX_SIZE_MESSAGE });
    stored = { status: "found", size: 1000, mimetype: "image/png" };
    expect(await finalizeBookUpload(BOOK, goodPath)).toEqual({ ok: false, message: UNSUPPORTED_BOOK_TYPE_MESSAGE });
    stored = { status: "found", size: 1000, mimetype: "application/pdf" };
    sniffBytes = [0, 1, 2, 3];
    const damaged = await finalizeBookUpload(BOOK, goodPath);
    expect(damaged).toMatchObject({ ok: false });
    expect(damaged).not.toHaveProperty("removed");
  });
  it("cancelBookUpload still tries both removals and never throws when one fails", async () => {
    removeFileThrows = true;
    const { cancelBookUpload } = await actions();
    await expect(cancelBookUpload(BOOK)).resolves.toBeUndefined();
  });
});
});

describe("what the person wants to learn", () => {
  it("is kept with the new book before anything is uploaded; without it nothing is written", async () => {
    const { prepareBookUpload } = await actions();
    await prepareBookUpload("t", "", "standard", 10, "x.txt", undefined, undefined, "  Start small\n");
    expect(calls["book_notes"]).toMatchObject([{ op: "insert", values: { user_id: USER, book_id: BOOK, body: "Start small", waiting: "Start small" } }]);
    calls = {};
    await prepareBookUpload("t", "", "standard", 10, "x.txt", undefined, undefined, " - ");
    expect(calls["book_notes"]).toBeUndefined();
  });
  it("too much is refused before a book is made", async () => {
    const { prepareBookUpload } = await actions();
    expect(await prepareBookUpload("t", "", "standard", 10, "x.txt", undefined, undefined, "x".repeat(20_001))).toMatchObject({ ok: false, message: expect.stringContaining("20,000") });
    expect(calls["books"]).toBeUndefined();
  });
});
