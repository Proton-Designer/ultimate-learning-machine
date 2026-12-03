// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const makePart = vi.fn();
const removePart = vi.fn();
const loadPodcast = vi.fn();
const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: async () => ({ supabase: "client", userId: "user-1" }), requirePageUser: async () => ({ id: "user-1" }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => "client" }));
vi.mock("@/lib/self-mastery/podcast/make", () => ({ makePart: (...a: unknown[]) => makePart(...a) }));
vi.mock("@/lib/self-mastery/podcast/store", () => ({ removePart: (...a: unknown[]) => removePart(...a), loadPodcast: (...a: unknown[]) => loadPodcast(...a) }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));
vi.mock("@/components/self-mastery/podcast-view", () => ({ PodcastView: "view", PodcastFailed: "failed" }));

import PodcastPage from "../[bookId]/podcast/page";
import { makePodcastPart, removePodcastPart } from "../[bookId]/podcast/actions";

const ID = "a1000000-0000-4000-8000-000000000001";
const page = (bookId: string) => PodcastPage({ params: Promise.resolve({ bookId }) });

beforeEach(() => {
  vi.clearAllMocks();
  makePart.mockResolvedValue({ status: "made" });
  removePart.mockResolvedValue(undefined);
});

describe("the podcast actions", () => {
  it("the person comes from the session; a made part redraws the page, a refused one does not", async () => {
    expect(await makePodcastPart(ID, "book", [ID])).toEqual({ status: "made" });
    expect(makePart.mock.calls[0]).toEqual(["client", "user-1", ID, "book", [ID]]);
    expect(revalidatePath).toHaveBeenCalledWith("/library/[bookId]/podcast", "page");
    revalidatePath.mockClear();
    makePart.mockResolvedValue({ status: "blocked", blocker: "no_key" });
    await makePodcastPart(ID, ID, [ID, ID, ID, ID]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
  it.each([["no", "book"], [ID, "everything"], [ID, ""]])("something that is not a book and a topic goes nowhere: %s %s", async (book, topic) => {
    expect(await makePodcastPart(book, topic, [ID])).toEqual({ status: "blocked", blocker: "no_topic" });
    expect(makePart).not.toHaveBeenCalled();
  });
  it.each<[string, unknown]>([["none", []], ["five", [ID, ID, ID, ID, ID]], ["not ids", ["x"]], ["not a list", ID], ["left out", undefined]])("nor a list of lessons that cannot be a part: %s", async (_name, listed) => {
    expect(await makePodcastPart(ID, "book", listed as string[])).toEqual({ status: "blocked", blocker: "no_topic" });
    expect(makePart).not.toHaveBeenCalled();
  });
  it("removing: own part only, and a failure is said", async () => {
    expect(await removePodcastPart(ID)).toEqual({ ok: true });
    expect(removePart.mock.calls[0]).toEqual(["client", "user-1", ID]);
    // the page is drawn again, or the removed part would stay on screen
    expect(revalidatePath).toHaveBeenCalledWith("/library/[bookId]/podcast", "page");
    revalidatePath.mockClear();
    removePart.mockRejectedValue(new Error("x"));
    expect(await removePodcastPart(ID)).toEqual({ ok: false });
    expect(await removePodcastPart("no")).toEqual({ ok: false });
    expect(removePart).toHaveBeenCalledTimes(2);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("the podcast page", () => {
  it("shows the person's own book; another one is not found; a failed read is said as a failure", async () => {
    loadPodcast.mockResolvedValue({ bookId: ID });
    expect(await page(ID)).toMatchObject({ type: "view", props: { podcast: { bookId: ID } } });
    expect(loadPodcast.mock.calls[0]).toEqual(["client", "user-1", ID]);
    loadPodcast.mockResolvedValue(null);
    await expect(page(ID)).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(page("nonsense")).rejects.toThrow("NEXT_NOT_FOUND");
    loadPodcast.mockRejectedValue(new Error("down"));
    expect(await page(ID)).toMatchObject({ type: "failed", props: { bookId: ID } });
    expect(makePart).not.toHaveBeenCalled();
  });
});
