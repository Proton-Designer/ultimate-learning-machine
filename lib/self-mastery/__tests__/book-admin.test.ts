import { describe, expect, it, vi, afterEach } from "vitest";
import { deleteBookCore, renameBookCore } from "../book-admin";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const BOOK = "33333333-3333-4333-8333-333333333333";

afterEach(() => vi.restoreAllMocks());

function renameClient(result: { data: unknown; error: unknown }) {
  const calls: { patch?: unknown; eq: [string, unknown][] } = { eq: [] };
  const chain: Record<string, unknown> = {};
  chain.update = vi.fn((patch: unknown) => ((calls.patch = patch), chain));
  chain.eq = vi.fn((c: string, v: unknown) => (calls.eq.push([c, v]), chain));
  chain.select = vi.fn(async () => result);
  return { client: { from: vi.fn(() => chain) } as never, calls };
}

describe("renameBookCore", () => {
  it("updates the title (tidied) and author for the caller's own book only", async () => {
    const { client, calls } = renameClient({ data: [{ id: BOOK }], error: null });
    const r = await renameBookCore(client, OWNER, BOOK, { title: "  Deep   Work \n", author: " Cal  Newport " });
    expect(r).toEqual({ ok: true });
    expect(calls.patch).toEqual({ title: "Deep Work", author: "Cal Newport" });
    expect(calls.eq).toEqual([["id", BOOK], ["user_id", OWNER]]);
  });

  it("leaves the author alone when it is not given, and clears it when it is blank", async () => {
    const a = renameClient({ data: [{ id: BOOK }], error: null });
    await renameBookCore(a.client, OWNER, BOOK, { title: "T" });
    expect(a.calls.patch).toEqual({ title: "T" });
    const b = renameClient({ data: [{ id: BOOK }], error: null });
    await renameBookCore(b.client, OWNER, BOOK, { title: "T", author: "   " });
    expect(b.calls.patch).toEqual({ title: "T", author: null });
  });

  it("cuts an over-long title to 200 characters", async () => {
    const { client, calls } = renameClient({ data: [{ id: BOOK }], error: null });
    await renameBookCore(client, OWNER, BOOK, { title: "x".repeat(500) });
    expect((calls.patch as { title: string }).title).toHaveLength(200);
  });

  it.each([
    [{ title: "" }, /title/],
    [{ title: "   " }, /title/],
    [{ title: 42 }, /title/],
    [null, /title/],
    ["Deep Work", /title/],
  ])("refuses bad input %j with a readable message and touches nothing", async (edits, message) => {
    const { client } = renameClient({ data: [{ id: BOOK }], error: null });
    const r = await renameBookCore(client, OWNER, BOOK, edits);
    expect(r).toMatchObject({ ok: false });
    expect((r as { message: string }).message).toMatch(message);
    expect((client as unknown as { from: ReturnType<typeof vi.fn> }).from).not.toHaveBeenCalled();
  });

  it("refuses a book id that is not a uuid", async () => {
    const { client } = renameClient({ data: [], error: null });
    expect(await renameBookCore(client, OWNER, "../../etc", { title: "T" })).toEqual({ ok: false, message: "That book id isn't valid." });
  });

  it("another person's book (no row updated) reads as not found", async () => {
    const { client } = renameClient({ data: [], error: null });
    expect(await renameBookCore(client, OWNER, BOOK, { title: "T" })).toEqual({ ok: false, message: "That book wasn't found." });
  });

  it("a database error becomes a generic message for the person, and its own message goes to the log (not an empty {})", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client } = renameClient({ data: null, error: { message: "SECRET relation books violates something" } });
    const r = await renameBookCore(client, OWNER, BOOK, { title: "T" });
    expect(r).toEqual({ ok: false, message: "Something went wrong. Try again in a moment." });
    expect(JSON.stringify(r)).not.toContain("SECRET");
    expect(log).toHaveBeenCalledWith("[book-admin]", "SECRET relation books violates something");
  });
});

function deleteClient(rpc: { data: unknown; error: unknown }) {
  const remove = vi.fn(async (_paths: string[]) => ({ error: null }));
  const list = vi.fn(async (_folder: string, _opts?: unknown) => ({ data: [] as { name: string }[], error: null as { message: string } | null }));
  const client = { rpc: vi.fn(async () => rpc), storage: { from: vi.fn(() => ({ remove, list })) } } as never;
  return { client, remove, list };
}

describe("deleteBookCore", () => {
  it("a real delete also removes the reader's own files (its folder), and only that folder", async () => {
    const { client, remove, list } = deleteClient({ data: { hard_deleted: true, storage_path: null }, error: null });
    list.mockResolvedValueOnce({ data: [{ name: "reader-v1.json" }, { name: "source.epub" }], error: null });
    expect(await deleteBookCore(client, OWNER, BOOK)).toEqual({ ok: true, hardDeleted: true });
    expect(list).toHaveBeenCalledWith(`${OWNER}/${BOOK}`, { limit: 100 });
    expect(remove).toHaveBeenCalledWith([`${OWNER}/${BOOK}/reader-v1.json`, `${OWNER}/${BOOK}/source.epub`]);
  });

  it("a hidden book (it has history) keeps its reader files, so a restored book still opens", async () => {
    const { client, remove, list } = deleteClient({ data: { hard_deleted: false, storage_path: `${OWNER}/book.pdf` }, error: null });
    expect(await deleteBookCore(client, OWNER, BOOK)).toEqual({ ok: true, hardDeleted: false });
    expect(list).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("a failure to clear the reader files never fails the delete (the book is already gone)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, list } = deleteClient({ data: { hard_deleted: true, storage_path: null }, error: null });
    list.mockRejectedValueOnce(new Error("storage down"));
    expect(await deleteBookCore(client, OWNER, BOOK)).toEqual({ ok: true, hardDeleted: true });
  });

  it("a real delete removes the original file when it is inside the owner's folder", async () => {
    const { client, remove } = deleteClient({ data: { hard_deleted: true, storage_path: `${OWNER}/book.pdf` }, error: null });
    expect(await deleteBookCore(client, OWNER, BOOK)).toEqual({ ok: true, hardDeleted: true });
    expect(remove).toHaveBeenCalledWith([`${OWNER}/book.pdf`]);
  });

  it.each([`${OTHER}/book.pdf`, `${OWNER}/../${OTHER}/book.pdf`, `/${OWNER}/book.pdf`, "book.pdf"])(
    "never removes a file outside the owner's folder (%s)",
    async (path) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { client, remove } = deleteClient({ data: { hard_deleted: true, storage_path: path }, error: null });
      expect(await deleteBookCore(client, OWNER, BOOK)).toEqual({ ok: true, hardDeleted: true });
      expect(remove).not.toHaveBeenCalled();
    },
  );

  it("a soft delete (the book has review history) keeps the file", async () => {
    const { client, remove } = deleteClient({ data: { hard_deleted: false, storage_path: `${OWNER}/book.pdf` }, error: null });
    expect(await deleteBookCore(client, OWNER, BOOK)).toEqual({ ok: true, hardDeleted: false });
    expect(remove).not.toHaveBeenCalled();
  });

  it("refuses a bad id before calling the database, and reports a database error generically", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const a = deleteClient({ data: null, error: null });
    expect(await deleteBookCore(a.client, OWNER, "nope")).toMatchObject({ ok: false });
    expect((a.client as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc).not.toHaveBeenCalled();
    const b = deleteClient({ data: null, error: { message: "delete_book: book not found for caller" } });
    expect(await deleteBookCore(b.client, OWNER, BOOK)).toEqual({ ok: false, message: "Something went wrong. Try again in a moment." });
  });
});
