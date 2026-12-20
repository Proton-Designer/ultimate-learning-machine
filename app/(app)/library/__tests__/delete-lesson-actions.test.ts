// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const revalidatePath = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: (...a: unknown[]) => requireUser(...a) }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import { deleteCard, deleteLesson } from "../delete-lesson-actions";
import { deleteCardForGood, deleteLessonForGood } from "@/lib/self-mastery/delete-lesson";

const LESSON = "11111111-1111-4111-8111-111111111111";
const CARD = "22222222-2222-4222-8222-222222222222";

/** A stand-in for the delete builder: records the delete and every filter, and answers with `result`. */
function fakeClient(result: { data: unknown; error: unknown } | (() => never)) {
  const calls: [string, unknown[]][] = [];
  const builder: Record<string, unknown> = {};
  for (const name of ["delete", "eq", "select"]) {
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

describe("deleteLessonForGood / deleteCardForGood", () => {
  it("delete the person's own lesson only (user_id asked for as well as the row rule)", async () => {
    const { client, calls } = fakeClient({ data: [{ id: LESSON, book_id: "b1" }], error: null });
    expect(await deleteLessonForGood(client, "user-1", LESSON)).toEqual({ status: "deleted", bookId: "b1" });
    expect(calls).toContainEqual(["from", ["lessons"]]);
    expect(calls).toContainEqual(["delete", []]);
    expect(calls).toContainEqual(["eq", ["id", LESSON]]);
    expect(calls).toContainEqual(["eq", ["user_id", "user-1"]]);
  });
  it("delete the person's own card only", async () => {
    const { client, calls } = fakeClient({ data: [{ id: CARD, book_id: "b1", lesson_id: LESSON }], error: null });
    expect(await deleteCardForGood(client, "user-1", CARD)).toEqual({ status: "deleted", bookId: "b1", lessonId: LESSON });
    expect(calls).toContainEqual(["from", ["cards"]]);
    expect(calls).toContainEqual(["eq", ["id", CARD]]);
    expect(calls).toContainEqual(["eq", ["user_id", "user-1"]]);
  });
  it("no row deleted (someone else's, or already gone): 'gone'", async () => {
    expect(await deleteLessonForGood(fakeClient({ data: [], error: null }).client, "user-1", LESSON)).toEqual({ status: "gone" });
    expect(await deleteCardForGood(fakeClient({ data: [], error: null }).client, "user-1", CARD)).toEqual({ status: "gone" });
  });
  it("a database error or a throw is 'failed', never thrown", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await deleteLessonForGood(fakeClient({ data: null, error: { message: "down" } }).client, "user-1", LESSON)).toEqual({ status: "failed" });
    const throws = () => {
      throw new Error("network");
    };
    expect(await deleteCardForGood(fakeClient(throws).client, "user-1", CARD)).toEqual({ status: "failed" });
    quiet.mockRestore();
  });
});

describe("deleteLesson / deleteCard actions", () => {
  it("use the signed-in person's own client and id, and refresh the book page, library and review", async () => {
    const { client, calls } = fakeClient({ data: [{ id: LESSON, book_id: "b1", lesson_id: LESSON }], error: null });
    requireUser.mockResolvedValue({ supabase: client, userId: "user-1" });
    expect(await deleteLesson(LESSON)).toEqual({ status: "deleted", bookId: "b1" });
    expect(calls).toContainEqual(["eq", ["user_id", "user-1"]]);
    expect(revalidatePath).toHaveBeenCalledWith("/library/b1");
    expect(revalidatePath).toHaveBeenCalledWith("/library");
    expect(revalidatePath).toHaveBeenCalledWith("/review");
    expect(await deleteCard(CARD)).toEqual({ status: "deleted", bookId: "b1", lessonId: LESSON });
  });
  it("an id that is not a uuid is 'gone' without touching the database", async () => {
    const { client, calls } = fakeClient({ data: [], error: null });
    requireUser.mockResolvedValue({ supabase: client, userId: "user-1" });
    expect(await deleteLesson("not-a-uuid")).toEqual({ status: "gone" });
    expect(await deleteCard("' or 1=1 --")).toEqual({ status: "gone" });
    expect(calls).toEqual([]);
  });
  it("another person's lesson: 'gone', nothing refreshed", async () => {
    requireUser.mockResolvedValue({ supabase: fakeClient({ data: [], error: null }).client, userId: "user-2" });
    expect(await deleteLesson(LESSON)).toEqual({ status: "gone" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
  it("a signed-out caller gets nothing (requireUser's own error)", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(deleteLesson(LESSON)).rejects.toThrow("Not authenticated");
    await expect(deleteCard(CARD)).rejects.toThrow("Not authenticated");
  });
});
