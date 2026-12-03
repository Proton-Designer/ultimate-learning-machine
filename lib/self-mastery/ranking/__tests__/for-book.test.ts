// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const loadBookRanking = vi.fn();
const getProfile = vi.fn();
const hasUsableIngestionKey = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: async () => ({ supabase: "client", userId: "u1" }), getProfile: () => getProfile() }));
vi.mock("@/lib/ai/gateway", () => ({ hasUsableIngestionKey: (...a: unknown[]) => hasUsableIngestionKey(...a) }));
vi.mock("../store", () => ({ loadBookRanking: (...a: unknown[]) => loadBookRanking(...a) }));

const { loadRankingForBook } = await import("../for-book");

const byLesson = new Map([["l1", { tier: "core", reason: "r" }]]);
const saved = (over = {}) => ({ available: true, rankedAt: "2026-12-03T23:30:00Z", ideas: 3, lowered: 2, byLesson, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  loadBookRanking.mockResolvedValue(saved());
  getProfile.mockResolvedValue({ timezone: "Asia/Tokyo" });
  hasUsableIngestionKey.mockResolvedValue({ usable: true });
});

describe("what the book page is told about its ranking", () => {
  it("the person's own ranking, dated in their time zone, with the ideas added since", async () => {
    await expect(loadRankingForBook("b1", ["l1", "l2", "l3"])).resolves.toEqual({
      view: { status: "ok", rankedOn: "4 December 2026", unranked: 2, lowered: 2, ranked: 3, ideas: 3, hasKey: true },
      byLesson,
    });
    expect(loadBookRanking).toHaveBeenCalledWith("client", "u1", "b1");
  });

  it("not ranked: no date, no groups, and nothing is called unranked", async () => {
    loadBookRanking.mockResolvedValue(saved({ rankedAt: null, ideas: 0, lowered: 0, byLesson: new Map() }));
    await expect(loadRankingForBook("b1", ["l1"])).resolves.toMatchObject({ view: { status: "ok", rankedOn: null, unranked: 0 }, byLesson: null });
  });

  it("without the database file it is not set up; a failed read is said as failed, never as not ranked", async () => {
    loadBookRanking.mockResolvedValue({ available: false });
    await expect(loadRankingForBook("b1", ["l1"])).resolves.toEqual({ view: { status: "not_set_up" }, byLesson: null });
    loadBookRanking.mockRejectedValue(new Error("down"));
    await expect(loadRankingForBook("b1", ["l1"])).resolves.toEqual({ view: { status: "failed" }, byLesson: null });
  });

  it("a key check that fails only takes the button away: the ranking still shows", async () => {
    hasUsableIngestionKey.mockRejectedValue(new Error("down"));
    await expect(loadRankingForBook("b1", ["l1"])).resolves.toMatchObject({ view: { status: "ok", hasKey: false }, byLesson });
  });
});
