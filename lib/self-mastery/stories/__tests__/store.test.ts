// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { MAX_LISTED, listStories, loadStories, removeStory, saveStory } from "../store";

/** Each table read answers from its own list of replies; every call is recorded with its table. */
function fakeClient(replies: Record<string, { data?: unknown; error: unknown }[]>) {
  const calls: [string, string, unknown[]][] = [];
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    for (const name of ["select", "eq", "in", "is", "order", "limit", "upsert", "delete"]) {
      builder[name] = (...args: unknown[]) => {
        calls.push([table, name, args]);
        return builder;
      };
    }
    builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(replies[table]?.shift() ?? { data: [], error: null }).then(resolve);
    return builder;
  });
  return { client: { from } as never, calls };
}
const filters = (calls: [string, string, unknown[]][], table: string) => calls.filter(([t, n]) => t === table && (n === "eq" || n === "is")).map(([, , a]) => a);
const row = (n: number) => ({ lesson_id: `l${n}`, title: `t${n}`, story: `s${n}`, made_at: "x" });

describe("reading stories", () => {
  it("of some lessons: only the person's own", async () => {
    const { client, calls } = fakeClient({ lesson_stories: [{ data: [row(1)], error: null }] });
    expect([...(await loadStories(client, "user-1", ["l1", "l2"])).stories]).toEqual([["l1", { title: "t1", story: "s1" }]]);
    expect(filters(calls, "lesson_stories")).toEqual([["user_id", "user-1"]]);
  });
  it("the list: own, newest first, only active lessons of ready books that are not binned", async () => {
    const { client, calls } = fakeClient({
      lesson_stories: [{ data: [row(1), row(2), row(3)], error: null }],
      lessons: [{ data: [{ id: "l1", book_id: "b1" }, { id: "l3", book_id: "gone" }], error: null }],
      books: [{ data: [{ id: "b1", title: "Book one" }], error: null }],
    });
    expect(await listStories(client, "user-1")).toEqual({ available: true, more: false, stories: [{ lessonId: "l1", bookId: "b1", bookTitle: "Book one", title: "t1", story: "s1" }] });
    expect(filters(calls, "lesson_stories")).toEqual([["user_id", "user-1"]]);
    expect(filters(calls, "lessons")).toEqual([["user_id", "user-1"], ["status", "active"]]);
    expect(filters(calls, "books")).toEqual([["user_id", "user-1"], ["status", "ready"], ["deleted_at", null]]);
    expect(calls.find(([t, n]) => t === "lesson_stories" && n === "order")![2]).toEqual(["made_at", { ascending: false }]);
  });
  it("a long list is cut and said", async () => {
    const rows = Array.from({ length: MAX_LISTED + 1 }, (_, i) => row(i));
    const { client } = fakeClient({
      lesson_stories: [{ data: rows, error: null }],
      lessons: [{ data: rows.map((r) => ({ id: r.lesson_id, book_id: "b" })), error: null }],
      books: [{ data: [{ id: "b", title: "B" }], error: null }],
    });
    const out = await listStories(client, "u");
    expect([out.stories.length, out.more, out.stories[0]!.lessonId]).toEqual([MAX_LISTED, true, "l0"]);
  });
  it("a full read of 400 saved rows says there are more, even when few of them can be listed; one row fewer does not", async () => {
    for (const [count, more] of [[400, true], [399, false]] as const) {
      const rows = Array.from({ length: count }, (_, i) => row(i));
      const { client, calls } = fakeClient({
        lesson_stories: [{ data: rows, error: null }],
        lessons: [{ data: [{ id: "l0", book_id: "b" }], error: null }, { data: [], error: null }],
        books: [{ data: [{ id: "b", title: "B" }], error: null }],
      });
      const out = await listStories(client, "u");
      expect([out.stories.length, out.more]).toEqual([1, more]);
      expect(calls.find(([t, n]) => t === "lesson_stories" && n === "limit")![2]).toEqual([400]);
    }
  });
  it("the table not applied yet: not available; any other error is thrown", async () => {
    for (const code of ["42P01", "PGRST205"]) {
      expect(await listStories(fakeClient({ lesson_stories: [{ error: { code } }] }).client, "u")).toEqual({ available: false, stories: [], more: false });
      expect(await loadStories(fakeClient({ lesson_stories: [{ error: { code } }] }).client, "u", ["l"])).toEqual({ available: false, stories: new Map() });
    }
    const boom = () => ({ data: null, error: Object.assign(new Error("boom"), { code: "XX000" }) });
    await expect(listStories(fakeClient({ lesson_stories: [boom()] }).client, "u")).rejects.toThrow("boom");
    await expect(listStories(fakeClient({ lesson_stories: [{ data: [row(1)], error: null }], lessons: [boom()] }).client, "u")).rejects.toThrow("boom");
    await expect(listStories(fakeClient({ lesson_stories: [{ data: [row(1)], error: null }], lessons: [{ data: [{ id: "l1", book_id: "b" }], error: null }], books: [boom()] }).client, "u")).rejects.toThrow("boom");
    await expect(loadStories(fakeClient({ lesson_stories: [boom()] }).client, "u", ["l"])).rejects.toThrow("boom");
    await expect(saveStory(fakeClient({ lesson_stories: [boom()] }).client, "u", "l", { title: "t", story: "s" })).rejects.toThrow("boom");
    await expect(removeStory(fakeClient({ lesson_stories: [boom()] }).client, "u", "l")).rejects.toThrow("boom");
  });
});

describe("writing stories", () => {
  it("saves one own row per lesson and removes only the own one", async () => {
    const saved = fakeClient({});
    await saveStory(saved.client, "user-1", "l1", { title: "t", story: "s" });
    const [rows, options] = saved.calls[0]![2] as [Record<string, unknown>, unknown];
    expect(rows).toMatchObject({ user_id: "user-1", lesson_id: "l1", title: "t", story: "s" });
    expect(options).toEqual({ onConflict: "user_id,lesson_id" });
    const removed = fakeClient({});
    await removeStory(removed.client, "user-1", "l1");
    expect(removed.calls.map(([, n, a]) => [n, ...a])).toEqual([["delete"], ["eq", "user_id", "user-1"], ["eq", "lesson_id", "l1"]]);
  });
});
