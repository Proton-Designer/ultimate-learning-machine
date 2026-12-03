// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const makeStory = vi.fn();
const removeStory = vi.fn();
const revalidatePath = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/self-mastery/stories/story", () => ({ makeStory: (...a: unknown[]) => makeStory(...a) }));
vi.mock("@/lib/self-mastery/stories/store", () => ({ removeStory: (...a: unknown[]) => removeStory(...a) }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import { makeLessonStory, removeLessonStory } from "../[bookId]/story-actions";

const L = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "client", userId: "user-1" });
  makeStory.mockResolvedValue({ status: "made", story: { title: "t", story: "s" } });
  removeStory.mockResolvedValue(undefined);
});

describe("a lesson's story actions", () => {
  it("signed out: nothing is made or removed", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(makeLessonStory(L)).rejects.toThrow("Not authenticated");
    await expect(removeLessonStory(L)).rejects.toThrow("Not authenticated");
    expect(makeStory).not.toHaveBeenCalled();
    expect(removeStory).not.toHaveBeenCalled();
  });
  it("act with the session's own client and id and refresh the book and the stories", async () => {
    expect(await makeLessonStory(L)).toMatchObject({ status: "made" });
    expect(makeStory).toHaveBeenCalledWith("client", "user-1", L);
    expect(await removeLessonStory(L)).toEqual({ ok: true });
    expect(removeStory).toHaveBeenCalledWith("client", "user-1", L);
    expect(revalidatePath.mock.calls.map((c) => c[0])).toEqual(["/library/[bookId]", "/library/stories", "/library/[bookId]", "/library/stories"]);
  });
  it("something that is not a lesson id goes nowhere; a failed removal is not claimed", async () => {
    expect(await makeLessonStory("x")).toEqual({ status: "blocked", blocker: "no_lesson" });
    expect(await removeLessonStory("x")).toEqual({ ok: false });
    expect(makeStory).not.toHaveBeenCalled();
    expect(removeStory).not.toHaveBeenCalled();
    removeStory.mockRejectedValue(new Error("db"));
    expect(await removeLessonStory(L)).toEqual({ ok: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
