// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ToolInputError, ToolNotFoundError } from "@/lib/mcp/tool-input-error";
import { MAX_ANSWER_CHARS, readTool, resolveReadOperation } from "../read";

/** A recording stand-in for the person's database client: remembers every call of the query chain and answers with fixed rows. */
function fakeClient(rows: Record<string, unknown>[], opts: { count?: number | null; single?: Record<string, unknown> | null; error?: string } = {}) {
  const calls: [string, ...unknown[]][] = [];
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "gte", "lte", "order"]) chain[m] = (...a: unknown[]) => (calls.push([m, ...a]), chain);
  chain.range = async (...a: unknown[]) => (calls.push(["range", ...a]), { data: rows, error: opts.error ? { message: opts.error } : null, count: opts.count === undefined ? rows.length : opts.count });
  chain.maybeSingle = async () => (calls.push(["maybeSingle"]), { data: opts.single ?? null, error: opts.error ? { message: opts.error } : null });
  const from = (t: string) => (calls.push(["from", t]), chain);
  return { client: { from } as unknown as SupabaseClient, calls };
}
const callsOf = (calls: [string, ...unknown[]][], name: string) => calls.filter((c) => c[0] === name).map((c) => c.slice(1));
const payload = (r: { result: { structuredContent?: unknown } }) => r.result.structuredContent as { items: Record<string, unknown>[]; has_more: boolean; cursor: string | null; total: number | null };

describe("readTool: scoping", () => {
  it("every list is scoped to the caller's id, from the table named by the registry", async () => {
    const { client, calls } = fakeClient([{ id: "b1", title: "T", created_at: "2026-01-01" }]);
    await readTool(client, "user-1", { domain: "self_mastery", entity: "book" });
    expect(callsOf(calls, "from")).toEqual([["books"]]);
    expect(callsOf(calls, "eq")).toContainEqual(["user_id", "user-1"]);
  });

  it("a read by id is scoped to the caller's id too", async () => {
    const { client, calls } = fakeClient([], { single: { id: "l1", title: "x" } });
    await readTool(client, "user-1", { domain: "self_mastery", entity: "lesson", id: "l1" });
    expect(callsOf(calls, "eq")).toEqual(expect.arrayContaining([["id", "l1"], ["user_id", "user-1"]]));
  });

  it("an unknown id is 'not found' (the caller's own wording), never data", async () => {
    const { client } = fakeClient([], { single: null });
    await expect(readTool(client, "user-1", { domain: "self_mastery", entity: "lesson", id: "nope" })).rejects.toBeInstanceOf(ToolNotFoundError);
  });
});

describe("readTool: hidden books", () => {
  it("the books table itself leaves out hidden books (deleted_at must be empty), in lists and by id", async () => {
    const list = fakeClient([]);
    await readTool(list.client, "u", { domain: "self_mastery", entity: "book" });
    expect(callsOf(list.calls, "is")).toContainEqual(["deleted_at", null]);
    const one = fakeClient([], { single: { id: "b" } });
    await readTool(one.client, "u", { domain: "self_mastery", entity: "book", id: "b" });
    expect(callsOf(one.calls, "is")).toContainEqual(["deleted_at", null]);
  });

  it.each([
    ["lesson", {}, "books.deleted_at", "books!inner(id)"],
    ["card", {}, "books.deleted_at", "books!inner(id)"],
    ["card_state", {}, "books.deleted_at", "books!inner(id)"],
    ["review", {}, "books.deleted_at", "books!inner(id)"],
    ["book_section", { filter: { book_id: "b1" } }, "books.deleted_at", "books!inner(id)"],
    ["source_chunk", { filter: { book_id: "b1" } }, "books.deleted_at", "books!inner(id)"],
    ["lesson_promotion", {}, "lessons.books.deleted_at", "lessons!inner(books!inner(id))"],
    ["lesson_verdict", {}, "lesson_promotions.lessons.books.deleted_at", "lesson_promotions!inner(lessons!inner(books!inner(id)))"],
  ])("%s: the row is joined to its book and a hidden book's rows are left out", async (entity, extra, filterPath, embed) => {
    const { client, calls } = fakeClient([]);
    await readTool(client, "u", { domain: "self_mastery", entity, ...extra } as never);
    expect(callsOf(calls, "is")).toContainEqual([filterPath, null]);
    expect(String(callsOf(calls, "select")[0][0])).toContain(embed);
  });

  it("the same guard applies when one row is read by id", async () => {
    const { client, calls } = fakeClient([], { single: { id: "c1" } });
    await readTool(client, "u", { domain: "self_mastery", entity: "card", id: "c1" });
    expect(callsOf(calls, "is")).toContainEqual(["books.deleted_at", null]);
  });

  it("the guard cannot be switched off by a filter (a caller's filter on the same names is refused)", async () => {
    const { client } = fakeClient([]);
    await expect(readTool(client, "u", { domain: "self_mastery", entity: "lesson", filter: { "books.deleted_at": "x" } })).rejects.toBeInstanceOf(ToolInputError);
    await expect(readTool(client, "u", { domain: "self_mastery", entity: "book", filter: { deleted_at: "x" } })).rejects.toBeInstanceOf(ToolInputError);
  });

  it("the embedded book never comes out in a row", async () => {
    const { client } = fakeClient([{ id: "l1", title: "T", books: { id: "b1" }, book_id: "b1" }]);
    const r = await readTool(client, "u", { domain: "self_mastery", entity: "lesson" });
    expect(JSON.stringify(payload(r).items)).not.toContain("books");
  });
});

describe("readTool: what comes out", () => {
  it("detail ids gives only id and updated_at", async () => {
    const { client, calls } = fakeClient([{ id: "b1", created_at: "t", title: "SECRET" }]);
    const r = await readTool(client, "u", { domain: "self_mastery", entity: "book", detail: "ids" });
    expect(payload(r).items[0]).toEqual({ id: "b1", updated_at: "t" });
    expect(String(callsOf(calls, "select")[0][0])).not.toContain("title");
  });

  it("`fields` narrows within the full columns and refuses any other column, named or not", async () => {
    const { client } = fakeClient([]);
    for (const bad of ["file_path", "user_id", "embedding", "error_message", "x; drop table books"]) {
      await expect(readTool(client, "u", { domain: "self_mastery", entity: "book", detail: "full", fields: [bad] })).rejects.toThrow(/not available for entity "book"/);
    }
    await expect(readTool(client, "u", { domain: "self_mastery", entity: "book", detail: "full", fields: ["title"] })).resolves.toBeDefined();
  });

  it("`fields` cannot widen `ids`", async () => {
    const { client, calls } = fakeClient([{ id: "b1", title: "T" }]);
    await readTool(client, "u", { domain: "self_mastery", entity: "book", detail: "ids", fields: ["title"] });
    expect(String(callsOf(calls, "select")[0][0])).not.toContain("title");
  });

  it("only listed columns are asked of the database", async () => {
    const { client, calls } = fakeClient([]);
    await readTool(client, "u", { domain: "self_mastery", entity: "book", detail: "full" });
    const select = String(callsOf(calls, "select")[0][0]);
    for (const c of ["file_path", "error_message", "user_id"]) expect(select).not.toContain(c);
  });

  it("long text is cut with an ellipsis", async () => {
    const { client } = fakeClient([{ id: "c1", book_id: "b", section_id: "s", text: "x".repeat(9000), sort_order: 1 }]);
    const r = await readTool(client, "u", { domain: "self_mastery", entity: "source_chunk", filter: { book_id: "b" }, detail: "full" });
    const text = payload(r).items[0].text as string;
    expect(text.length).toBe(4001);
    expect(text.endsWith("…")).toBe(true);
  });
});

describe("readTool: limits", () => {
  it("a page is at most 20 rows, and 5 for book text; a bigger limit is refused", async () => {
    const a = fakeClient([]);
    await readTool(a.client, "u", { domain: "self_mastery", entity: "lesson" });
    expect(callsOf(a.calls, "range")).toEqual([[0, 19]]);
    const b = fakeClient([]);
    await readTool(b.client, "u", { domain: "self_mastery", entity: "source_chunk", filter: { book_id: "x" } });
    expect(callsOf(b.calls, "range")).toEqual([[0, 4]]);
    await expect(readTool(b.client, "u", { domain: "self_mastery", entity: "source_chunk", filter: { book_id: "x" }, limit: 6 })).rejects.toThrow(/from 1 to 5/);
    await expect(readTool(a.client, "u", { domain: "self_mastery", entity: "lesson", limit: 21 })).rejects.toThrow(/from 1 to 20/);
    await expect(readTool(a.client, "u", { domain: "self_mastery", entity: "lesson", limit: 0 })).rejects.toThrow(ToolInputError);
  });

  it("book text and sections are never returned as an unscoped list", async () => {
    const { client } = fakeClient([]);
    await expect(readTool(client, "u", { domain: "self_mastery", entity: "source_chunk" })).rejects.toThrow(/filter\.book_id/);
    await expect(readTool(client, "u", { domain: "self_mastery", entity: "book_section", filter: { book_id: "" } })).rejects.toThrow(/filter\.book_id/);
  });

  it("the whole answer never exceeds the size limit: rows are dropped from the end and has_more says so", async () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: `l${i}`, created_at: "t", core_claim: "c".repeat(1000), mechanism: "m".repeat(2000), action_template: "a".repeat(1000), provenance_quote: "q".repeat(1000), title: "t", status: "ready", rank: i, section_id: "s", book_id: "b" }));
    const { client } = fakeClient(rows, { count: 20 });
    const r = await readTool(client, "u", { domain: "self_mastery", entity: "lesson", detail: "full" });
    const text = r.result.content[0].type === "text" ? r.result.content[0].text : "";
    expect(text.length).toBeLessThanOrEqual(MAX_ANSWER_CHARS);
    const p = payload(r);
    expect(p.items.length).toBeLessThan(20);
    expect(p.has_more).toBe(true);
    expect(p.cursor).not.toBeNull();
    expect(Buffer.from(p.cursor!, "base64url").toString()).toBe(String(p.items.length));
  });

  it("an unknown domain, entity, filter, range or detail is refused with the valid names", async () => {
    const { client } = fakeClient([]);
    await expect(readTool(client, "u", { domain: "school", entity: "x" })).rejects.toThrow(/Unknown domain/);
    await expect(readTool(client, "u", { domain: "self_mastery", entity: "question" })).rejects.toThrow(/Known entities/);
    await expect(readTool(client, "u", { domain: "self_mastery", entity: "book", filter: { title: "x" } })).rejects.toThrow(/not filterable/);
    await expect(readTool(client, "u", { domain: "self_mastery", entity: "book", filter: { status: { gte: "a" } } })).rejects.toThrow(/can't be range-filtered/);
    await expect(readTool(client, "u", { domain: "self_mastery", entity: "book", detail: "everything" as never })).rejects.toThrow(/Invalid detail/);
  });

  it("a database error is thrown as a plain error (the operation core hides it behind a generic sentence)", async () => {
    const { client } = fakeClient([], { error: "relation books SECRET" });
    await expect(readTool(client, "u", { domain: "self_mastery", entity: "book" })).rejects.toThrow("relation books SECRET");
  });

  it("names the operation for the audit log", () => {
    expect(resolveReadOperation({ domain: "self_mastery", entity: "book" })).toBe("self_mastery.book.read");
  });
});

describe("readTool: one row that is too large", () => {
  it("a single row over the answer limit is refused with a plain message, by id (a column that is not cut: a lesson's title)", async () => {
    const { client } = fakeClient([], { single: { id: "l1", title: "x".repeat(MAX_ANSWER_CHARS + 10) } });
    await expect(readTool(client, "u", { domain: "self_mastery", entity: "lesson", id: "l1" })).rejects.toThrow(/too large to return whole/);
  });
  it("and in a list, a single row over the limit is refused too (never returned half)", async () => {
    const { client } = fakeClient([{ id: "l1", title: "x".repeat(MAX_ANSWER_CHARS + 10) }]);
    await expect(readTool(client, "u", { domain: "self_mastery", entity: "lesson" })).rejects.toThrow(/too large to return/);
  });
});
