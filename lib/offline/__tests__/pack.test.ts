import { beforeEach, describe, expect, it, vi } from "vitest";
const fetchFeedLessons = vi.fn();
const fetchQueueEntries = vi.fn();
const hydrateQueueCards = vi.fn();
const listStories = vi.fn();
const listNewestParts = vi.fn();
vi.mock("@/lib/self-mastery/podcast/store", () => ({ listNewestParts: (...a: unknown[]) => listNewestParts(...a) }));
vi.mock("@/lib/self-mastery/feed/build-feed", () => ({ fetchFeedLessons: (...a: unknown[]) => fetchFeedLessons(...a) }));
vi.mock("@/lib/self-mastery/session/build-session", () => ({ fetchQueueEntries: (...a: unknown[]) => fetchQueueEntries(...a), hydrateQueueCards: (...a: unknown[]) => hydrateQueueCards(...a) }));
vi.mock("@/lib/self-mastery/stories/store", () => ({ listStories: (...a: unknown[]) => listStories(...a) }));
import { buildOfflinePack, PACK_PODCASTS, PACK_STORIES } from "../pack";

const asked: unknown[][] = [];
const client = (reply: unknown) => ({ from: (t: string) => { const q: Record<string, unknown> = {}; q.select = () => q; q.eq = (...a: unknown[]) => (asked.push([t, ...a]), q); q.in = async (...a: unknown[]) => (asked.push([t, "in", ...a]), reply); return q; } }) as never;

beforeEach(() => {
  asked.length = 0;
  fetchFeedLessons.mockReset().mockResolvedValue([{ kind: "lesson", id: "l1", title: "T", why: "W", action: null, bookTitle: "B" }]);
  listStories.mockReset().mockResolvedValue({ available: true, stories: Array.from({ length: 30 }, (_, i) => ({ lessonId: `l${i}`, bookId: "b", bookTitle: "B", title: `S${i}`, story: "s" })), more: false });
  listNewestParts.mockReset().mockResolvedValue([{ title: "A talk", bookTitle: "B", lines: [{ speaker: "a", text: "hi" }, { speaker: "b", text: "yo" }] }]);
  fetchQueueEntries.mockReset().mockResolvedValue([{ cardId: "c1", reason: "due" }, { cardId: "c2", reason: "new" }, { cardId: "c3", reason: "warm_up" }]);
  hydrateQueueCards.mockReset().mockImplementation(async (_c, e: { cardId: string }[]) => e.map((x) => ({ id: x.cardId, lessonId: "l", prompt: `ask ${x.cardId}` })));
});

describe("buildOfflinePack", () => {
  it("own ideas, at most 20 stories, and due cards with their answers; no new cards; a card without an answer is left out", async () => {
    const p = await buildOfflinePack(client({ data: [{ id: "c1", answer: "a1" }], error: null }), "me", new Date("2026-12-03T00:00:00Z"));
    expect(p).toMatchObject({ owner: "me", madeAt: "2026-12-03T00:00:00.000Z", ideas: [{ title: "T", why: "W", action: null, book: "B" }], cards: [{ prompt: "ask c1", answer: "a1" }] });
    expect(p.stories).toHaveLength(PACK_STORIES);
    expect(asked).toContainEqual(["cards", "user_id", "me"]);
    expect(asked).toContainEqual(["cards", "in", "id", ["c1", "c3"]]);
    expect(fetchFeedLessons.mock.calls[0]![1]).toBe("me");
    expect(listStories.mock.calls[0]![1]).toBe("me");
    expect(p.podcasts).toEqual([{ title: "A talk", book: "B", lines: [{ who: "Alex", text: "hi" }, { who: "Sam", text: "yo" }] }]);
    expect(listNewestParts.mock.calls[0]!.slice(1)).toEqual(["me", PACK_PODCASTS]);
    expect(PACK_PODCASTS).toBe(10);
  });
  it("any failed read throws: no half pack", async () => {
    await expect(buildOfflinePack(client({ data: null, error: new Error("x") }), "me")).rejects.toThrow("x");
    listNewestParts.mockRejectedValueOnce(new Error("z"));
    await expect(buildOfflinePack(client({ data: [], error: null }), "me")).rejects.toThrow("z");
    listStories.mockRejectedValue(new Error("y"));
    await expect(buildOfflinePack(client({ data: [], error: null }), "me")).rejects.toThrow("y");
  });
});
