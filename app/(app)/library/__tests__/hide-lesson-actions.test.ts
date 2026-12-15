// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const revalidatePath = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: (...a: unknown[]) => requireUser(...a) }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import { hideLesson, unhideLesson } from "../hide-lesson-actions";
import { setLessonHidden } from "@/lib/self-mastery/hide-lesson";

const LESSON = "11111111-1111-4111-8111-111111111111";

/** A stand-in for the update builder: records the update and every filter, and answers with `result`. */
function fakeClient(result: { data: unknown; error: unknown } | (() => never)) {
  const calls: [string, unknown[]][] = [];
  const builder: Record<string, unknown> = {};
  for (const name of ["update", "eq", "select"]) {
    builder[name] = (...args: unknown[]) => {
      calls.push([name, args]);
      if (name === "select") return typeof result === "function" ? result() : Promise.resolve(result);
      return builder;
    };
  }
  const from = vi.fn((table: string) => {
    calls.push(["from", [table]]);
    return builder;
  });
  return { client: { from } as never, calls };
}

beforeEach(() => {
  requireUser.mockReset();
  revalidatePath.mockReset();
});

describe("setLessonHidden", () => {
  const now = new Date("2026-12-14T10:00:00Z");
  it("sets hidden_at on the person's own lesson only (user_id asked for as well as the row rule)", async () => {
    const { client, calls } = fakeClient({ data: [{ id: LESSON, book_id: "b1" }], error: null });
    expect(await setLessonHidden(client, "user-1", LESSON, true, now)).toEqual({ status: "hidden", bookId: "b1" });
    expect(calls).toContainEqual(["from", ["lessons"]]);
    expect(calls).toContainEqual(["update", [{ hidden_at: "2026-12-14T10:00:00.000Z" }]]);
    expect(calls).toContainEqual(["eq", ["id", LESSON]]);
    expect(calls).toContainEqual(["eq", ["user_id", "user-1"]]);
  });
  it("Restore clears hidden_at; nothing is deleted", async () => {
    const { client, calls } = fakeClient({ data: [{ id: LESSON, book_id: "b1" }], error: null });
    expect(await setLessonHidden(client, "user-1", LESSON, false, now)).toEqual({ status: "shown", bookId: "b1" });
    expect(calls).toContainEqual(["update", [{ hidden_at: null }]]);
    expect(calls.map(([n]) => n)).not.toContain("delete");
  });
  it("no row changed (someone else's lesson, or gone): 'gone'", async () => {
    const { client } = fakeClient({ data: [], error: null });
    expect(await setLessonHidden(client, "user-1", LESSON, true, now)).toEqual({ status: "gone" });
  });
  it("a database error or a throw is 'failed', never thrown", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await setLessonHidden(fakeClient({ data: null, error: { message: "column does not exist" } }).client, "user-1", LESSON, true, now)).toEqual({ status: "failed" });
    expect(
      await setLessonHidden(
        fakeClient(() => {
          throw new Error("network");
        }).client,
        "user-1",
        LESSON,
        true,
        now,
      ),
    ).toEqual({ status: "failed" });
    quiet.mockRestore();
  });
});

describe("hideLesson / unhideLesson", () => {
  it("use the signed-in person's own client and id, and refresh the book page and library", async () => {
    const { client, calls } = fakeClient({ data: [{ id: LESSON, book_id: "b1" }], error: null });
    requireUser.mockResolvedValue({ supabase: client, userId: "user-1" });
    expect(await hideLesson(LESSON)).toEqual({ status: "hidden", bookId: "b1" });
    expect(calls).toContainEqual(["eq", ["user_id", "user-1"]]);
    expect(revalidatePath).toHaveBeenCalledWith("/library/b1");
    expect(revalidatePath).toHaveBeenCalledWith("/library");
    expect(await unhideLesson(LESSON)).toEqual({ status: "shown", bookId: "b1" });
  });
  it("an id that is not a uuid is 'gone' without touching the database", async () => {
    const { client, calls } = fakeClient({ data: [], error: null });
    requireUser.mockResolvedValue({ supabase: client, userId: "user-1" });
    expect(await hideLesson("not-a-uuid")).toEqual({ status: "gone" });
    expect(await unhideLesson("' or 1=1 --")).toEqual({ status: "gone" });
    expect(calls).toEqual([]);
  });
  it("another person's lesson: 'gone', nothing refreshed", async () => {
    const { client } = fakeClient({ data: [], error: null });
    requireUser.mockResolvedValue({ supabase: client, userId: "user-2" });
    expect(await hideLesson(LESSON)).toEqual({ status: "gone" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
  it("a database failure is returned, not thrown", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    requireUser.mockResolvedValue({ supabase: fakeClient({ data: null, error: { message: "down" } }).client, userId: "user-1" });
    await expect(hideLesson(LESSON)).resolves.toEqual({ status: "failed" });
    quiet.mockRestore();
  });
  it("a signed-out caller gets nothing (requireUser's own error, which runSave reads as signed out)", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(hideLesson(LESSON)).rejects.toThrow("Not authenticated");
  });
});
