// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const bookIdeas = vi.fn();
const createPalace = vi.fn();
const moveSpot = vi.fn();
const saveSpot = vi.fn();
const addSpots = vi.fn();
const removeSpot = vi.fn();
const deletePalace = vi.fn();
const revalidatePath = vi.fn();
const draftImages = vi.fn();
const recordLearnWalk = vi.fn();
const recordRecallWalk = vi.fn();
vi.mock("@/lib/self-mastery/palaces/draft-images", () => ({ draftImages: (...a: unknown[]) => draftImages(...a) }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("@/lib/self-mastery/palaces/store", async (orig) => ({
  ...(await orig<typeof import("@/lib/self-mastery/palaces/store")>()),
  bookIdeas: (...a: unknown[]) => bookIdeas(...a),
  createPalace: (...a: unknown[]) => createPalace(...a),
  moveSpot: (...a: unknown[]) => moveSpot(...a),
  saveSpot: (...a: unknown[]) => saveSpot(...a),
  addSpots: (...a: unknown[]) => addSpots(...a),
  removeSpot: (...a: unknown[]) => removeSpot(...a),
  deletePalace: (...a: unknown[]) => deletePalace(...a),
  recordLearnWalk: (...a: unknown[]) => recordLearnWalk(...a),
  recordRecallWalk: (...a: unknown[]) => recordRecallWalk(...a),
}));

import { addItems, buildPalace, draftPictures, logLearnWalk, logRecallWalk, moveItem, removeItem, removePalace, saveItem } from "../palaces/palace-actions";

const R = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
const B = "cccccccc-1111-4111-8111-cccccccccccc";
const PAL = "dddddddd-1111-4111-8111-dddddddddddd";
const S = "eeeeeeee-1111-4111-8111-eeeeeeeeeeee";
const PL = "ffffffff-1111-4111-8111-ffffffffffff";
const ideas = [
  { lessonId: "l1", title: "Core one", claim: "c1", tier: "core" },
  { lessonId: "l2", title: "Core two", claim: "c2", tier: "core" },
  { lessonId: "l3", title: "Useful", claim: "c3", tier: "useful" },
];

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "client", userId: "user-1" });
  bookIdeas.mockResolvedValue({ title: "Unlimited Memory", ideas });
  createPalace.mockResolvedValue(PAL);
  moveSpot.mockResolvedValue(true);
  saveSpot.mockResolvedValue(true);
  addSpots.mockResolvedValue(true);
  removeSpot.mockResolvedValue(undefined);
  deletePalace.mockResolvedValue(undefined);
});

describe("building a palace", () => {
  it("signed out: nothing is made", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(buildPalace({ routeId: R, title: "x", source: "own", list: "a" })).rejects.toThrow("Not authenticated");
    expect(createPalace).not.toHaveBeenCalled();
  });

  it("from a book: the server reads the ideas itself and takes the first `count`, each with its lesson", async () => {
    expect(await buildPalace({ routeId: R, title: "UM top 2", source: "book", bookId: B, count: 2 })).toEqual({ ok: true, palaceId: PAL });
    expect(bookIdeas).toHaveBeenCalledWith("client", "user-1", B);
    expect(createPalace).toHaveBeenCalledWith("client", "user-1", {
      routeId: R,
      title: "UM top 2",
      source: "book",
      bookId: B,
      keep: undefined,
      items: [
        { item: "Core one", detail: "c1", lessonId: "l1" },
        { item: "Core two", detail: "c2", lessonId: "l2" },
      ],
    });
    expect(revalidatePath).toHaveBeenCalledWith("/library/palaces");
  });

  it("from a book with no title: the book's title is used", async () => {
    await buildPalace({ routeId: R, title: " ", source: "book", bookId: B });
    expect(createPalace.mock.calls[0]![2]).toMatchObject({ title: "Unlimited Memory", items: expect.arrayContaining([expect.anything()]) });
    expect(createPalace.mock.calls[0]![2].items).toHaveLength(3);
  });

  it("from an own list: one item per line, a colon starts the note, no book", async () => {
    await buildPalace({ routeId: R, title: "Shopping", source: "own", list: "Milk\n\nBread: seeded", bookId: B, keep: true });
    expect(createPalace).toHaveBeenCalledWith("client", "user-1", {
      routeId: R,
      title: "Shopping",
      source: "own",
      bookId: null,
      keep: true,
      items: [{ item: "Milk" }, { item: "Bread", detail: "seeded" }],
    });
  });

  it("refused with words, nothing made: no book, someone else's book, empty list, no title, too many, bad ids", async () => {
    expect(await buildPalace({ routeId: R, title: "x", source: "book" })).toMatchObject({ ok: false, reason: "invalid" });
    bookIdeas.mockResolvedValueOnce(null);
    expect(await buildPalace({ routeId: R, title: "x", source: "book", bookId: B })).toMatchObject({ ok: false, reason: "not_found" });
    bookIdeas.mockResolvedValueOnce({ title: "Empty", ideas: [] });
    expect(await buildPalace({ routeId: R, title: "x", source: "book", bookId: B })).toMatchObject({ ok: false, reason: "invalid" });
    expect(await buildPalace({ routeId: R, title: "x", source: "own", list: " \n " })).toMatchObject({ ok: false, reason: "invalid" });
    expect(await buildPalace({ routeId: R, title: " ", source: "own", list: "a" })).toMatchObject({ ok: false, message: "Give the palace a title." });
    expect(await buildPalace({ routeId: R, title: "x", source: "own", list: Array.from({ length: 201 }, (_, i) => `i${i}`).join("\n") })).toMatchObject({ ok: false, reason: "invalid" });
    expect(await buildPalace({ routeId: "x", title: "x", source: "own", list: "a" })).toMatchObject({ ok: false, reason: "invalid" });
    expect(createPalace).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("a route that is gone, the table not there, or any other failure: says so, nothing claimed", async () => {
    createPalace.mockRejectedValueOnce(new Error("no such route"));
    expect(await buildPalace({ routeId: R, title: "x", source: "own", list: "a" })).toMatchObject({ ok: false, reason: "not_found" });
    createPalace.mockRejectedValueOnce({ code: "42P01" });
    expect(await buildPalace({ routeId: R, title: "x", source: "own", list: "a" })).toMatchObject({ ok: false, reason: "not_set_up" });
    createPalace.mockRejectedValueOnce(new Error("db"));
    expect(await buildPalace({ routeId: R, title: "x", source: "own", list: "a" })).toEqual({ ok: false, reason: "failed", message: "Couldn't make the palace. Try again." });
  });
});

describe("changing a palace", () => {
  it("moves an item, or takes it off its place", async () => {
    expect(await moveItem(PAL, S, PL)).toEqual({ ok: true });
    expect(moveSpot).toHaveBeenCalledWith("client", "user-1", PAL, S, PL);
    expect(await moveItem(PAL, S, null)).toEqual({ ok: true });
    expect(moveSpot).toHaveBeenLastCalledWith("client", "user-1", PAL, S, null);
  });

  it("an item that is gone, or bad ids: says reload; nothing claimed", async () => {
    moveSpot.mockResolvedValueOnce(false);
    expect(await moveItem(PAL, S, PL)).toMatchObject({ ok: false });
    expect(await moveItem("x", S, PL)).toMatchObject({ ok: false });
    saveSpot.mockResolvedValueOnce(false);
    expect(await saveItem(PAL, S, { item: "a", detail: "", image: "" })).toMatchObject({ ok: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("saves an item's text and picture; an empty item is refused", async () => {
    expect(await saveItem(PAL, S, { item: "Milk", detail: "", image: "A cow in the fridge" })).toEqual({ ok: true });
    expect(saveSpot).toHaveBeenCalledWith("client", "user-1", PAL, S, { item: "Milk", detail: "", image: "A cow in the fridge" });
    expect(await saveItem(PAL, S, { item: " ", detail: "", image: "" })).toMatchObject({ ok: false });
    expect(saveSpot).toHaveBeenCalledTimes(1);
  });

  it("adds items from a list; too many is refused with words", async () => {
    expect(await addItems(PAL, "Eggs\nTea: green")).toEqual({ ok: true });
    expect(addSpots).toHaveBeenCalledWith("client", "user-1", PAL, [{ item: "Eggs" }, { item: "Tea", detail: "green" }]);
    addSpots.mockRejectedValueOnce(new Error("a palace holds at most 200 items"));
    expect(await addItems(PAL, "x")).toEqual({ ok: false, message: "A palace holds at most 200 items." });
    expect(await addItems(PAL, "  ")).toMatchObject({ ok: false });
  });

  it("removes an item and a palace; a failure is not claimed as done", async () => {
    expect(await removePalace(PAL)).toEqual({ ok: true });
    expect(deletePalace).toHaveBeenCalledWith("client", "user-1", PAL);
    deletePalace.mockRejectedValueOnce(new Error("db"));
    expect(await removePalace(PAL)).toMatchObject({ ok: false });
    expect(await removePalace("x")).toMatchObject({ ok: false });
    expect(await removeItem(PAL, S)).toEqual({ ok: true });
    expect(removeSpot).toHaveBeenCalledWith("client", "user-1", PAL, S);
    removeSpot.mockRejectedValueOnce(new Error("db"));
    expect(await removeItem(PAL, S)).toMatchObject({ ok: false });
  });
});

describe("drafting pictures", () => {
  it("passes the session's own client and id; refreshes only when drafted; a bad id sends nothing", async () => {
    draftImages.mockResolvedValueOnce({ status: "drafted", count: 2, left: 0 });
    expect(await draftPictures(PAL)).toEqual({ status: "drafted", count: 2, left: 0 });
    expect(draftImages).toHaveBeenCalledWith("client", "user-1", PAL);
    expect(revalidatePath).toHaveBeenCalled();
    revalidatePath.mockClear();
    draftImages.mockResolvedValueOnce({ status: "blocked", blocker: "no_key" });
    expect(await draftPictures(PAL)).toEqual({ status: "blocked", blocker: "no_key" });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(await draftPictures("x")).toEqual({ status: "blocked", blocker: "not_found" });
    expect(draftImages).toHaveBeenCalledTimes(2);
  });
});

describe("logging a learning walk", () => {
  it("logs the direction for the session's own person; bad input, nothing placed or a failure: says so", async () => {
    recordLearnWalk.mockResolvedValueOnce(true);
    expect(await logLearnWalk(PAL, "backward")).toEqual({ ok: true });
    expect(recordLearnWalk).toHaveBeenCalledWith("client", "user-1", PAL, "backward");
    expect(await logLearnWalk(PAL, "sideways" as never)).toMatchObject({ ok: false });
    expect(await logLearnWalk("x", "forward")).toMatchObject({ ok: false });
    expect(recordLearnWalk).toHaveBeenCalledTimes(1);
    recordLearnWalk.mockResolvedValueOnce(false);
    expect(await logLearnWalk(PAL, "forward")).toMatchObject({ ok: false, message: "This palace has no items to walk." });
    recordLearnWalk.mockRejectedValueOnce(new Error("db"));
    expect(await logLearnWalk(PAL, "forward")).toMatchObject({ ok: false });
  });
});

describe("logging a recall walk", () => {
  it("sends only the marks; the score comes from the server", async () => {
    recordRecallWalk.mockResolvedValueOnce({ total: 3, recalled: 2, missed: [S] });
    expect(await logRecallWalk(PAL, "forward", [S])).toEqual({ ok: true, total: 3, recalled: 2 });
    expect(recordRecallWalk).toHaveBeenCalledWith("client", "user-1", PAL, "forward", [S]);
  });
  it("bad marks, nothing placed or a failure: says so, nothing claimed", async () => {
    expect(await logRecallWalk(PAL, "forward", ["not-an-id"])).toMatchObject({ ok: false });
    expect(await logRecallWalk(PAL, "forward", Array.from({ length: 201 }, () => S))).toMatchObject({ ok: false });
    expect(recordRecallWalk).not.toHaveBeenCalled();
    recordRecallWalk.mockResolvedValueOnce(null);
    expect(await logRecallWalk(PAL, "forward", [])).toMatchObject({ ok: false, message: "This palace has no items to recall." });
    recordRecallWalk.mockRejectedValueOnce(new Error("db"));
    expect(await logRecallWalk(PAL, "forward", [])).toMatchObject({ ok: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
