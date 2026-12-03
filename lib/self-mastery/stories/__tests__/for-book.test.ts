// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const loadStories = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("../store", () => ({ loadStories: (...a: unknown[]) => loadStories(...a) }));

import { loadLessonStories } from "../for-book";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "client", userId: "user-1" });
  loadStories.mockResolvedValue({ available: true, stories: new Map([["a", { title: "t", story: "s" }]]) });
});

describe("what a book page shows under Story", () => {
  it("the person's own saved stories", async () => {
    const of = await loadLessonStories(["a", "b"]);
    expect([of("a"), of("b")]).toEqual([{ story: { title: "t", story: "s" } }, { story: null }]);
    expect(loadStories).toHaveBeenCalledWith("client", "user-1", ["a", "b"]);
  });
  it("without the database file nothing is offered; a failed read never breaks the page", async () => {
    loadStories.mockResolvedValue({ available: false, stories: new Map() });
    expect((await loadLessonStories(["a"]))("a")).toBeNull();
    loadStories.mockRejectedValue(new Error("db"));
    expect((await loadLessonStories(["a"]))("a")).toBe("failed");
  });
});
