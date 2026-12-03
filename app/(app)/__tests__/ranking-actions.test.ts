// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const rankBook = vi.fn();
const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/self-mastery/ranking/rank", () => ({ rankBook: (...a: unknown[]) => rankBook(...a), WORDS: { no_book: "no book" } }));

const { rankBookIdeas } = await import("../library/[bookId]/ranking-actions");
const BOOK = "0b1e8f6e-0000-4000-8000-000000000000";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "client", userId: "u1" });
  rankBook.mockResolvedValue({ status: "saved", ideas: 2, lowered: 0 });
});

describe("the ranking action", () => {
  it("acts for the signed-in person only, and refreshes the pages that show a ranking", async () => {
    await expect(rankBookIdeas(BOOK)).resolves.toEqual({ status: "saved", ideas: 2, lowered: 0 });
    expect(rankBook).toHaveBeenCalledWith("client", "u1", BOOK);
    expect(revalidatePath.mock.calls.map((c) => c[0])).toEqual(["/library/[bookId]", "/library/concepts", "/feed"]);
  });
  it("a signed-out caller gets nowhere", async () => {
    requireUser.mockRejectedValue(new Error("NEXT_REDIRECT:/login"));
    await expect(rankBookIdeas(BOOK)).rejects.toThrow("NEXT_REDIRECT");
    expect(rankBook).not.toHaveBeenCalled();
  });
  it("something that is no book id is refused unread", async () => {
    await expect(rankBookIdeas("1; drop")).resolves.toEqual({ status: "failed", message: "no book" });
    expect(rankBook).not.toHaveBeenCalled();
  });
  it("a refusal leaves the pages as they are", async () => {
    rankBook.mockResolvedValue({ status: "failed", message: "no" });
    await rankBookIdeas(BOOK);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
