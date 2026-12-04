// @vitest-environment jsdom
// The browser's side of ratings kept from practice without internet.
import { beforeEach, describe, expect, it } from "vitest";
import { clearNews, forgetRatings, readNews, settle, tidyRatings, toSend, waitingRatings } from "../ratings";
import { KEEP_DAYS, NEWS_PREFIX, RATING_PREFIX, newsWords, readRating, type KeptRating } from "../ratings-rules";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const DAY = 86_400_000;
const kept = (id: string, owner: string, at: number, extra: Partial<KeptRating> = {}): KeptRating => ({ v: 1, id, card: `card-${id}`, rating: 3, at, elapsed: 4000, owner, downloadedAt: "2026-12-01T00:00:00Z", ...extra });
const put = (r: KeptRating) => localStorage.setItem(RATING_PREFIX + r.id, JSON.stringify(r));

beforeEach(() => localStorage.clear());

describe("waiting ratings", () => {
  it("hands out only this person's, oldest first", () => {
    put(kept("b", "me", NOW - 1000));
    put(kept("a", "me", NOW - 5000));
    put(kept("c", "someone else", NOW - 9000));
    expect(waitingRatings("me").map((r) => r.id)).toEqual(["a", "b"]);
    expect(waitingRatings("nobody")).toEqual([]);
  });
  it("tidying removes the unreadable and other people's too old ones; never this person's, nor another's recent ones", () => {
    put(kept("mine-old", "me", NOW - (KEEP_DAYS + 5) * DAY));
    put(kept("theirs-old", "them", NOW - (KEEP_DAYS + 1) * DAY));
    put(kept("theirs-new", "them", NOW - (KEEP_DAYS - 1) * DAY));
    localStorage.setItem(RATING_PREFIX + "junk", "{");
    localStorage.setItem("something-else", "stays");
    tidyRatings("me", NOW);
    expect(Object.keys(localStorage).sort()).toEqual([RATING_PREFIX + "mine-old", RATING_PREFIX + "theirs-new", "something-else"].sort());
  });
  it("sends how long ago, not the browser's clock time, and not whose it is", () => {
    expect(toSend(kept("a", "me", NOW - 90_000), NOW)).toEqual({ id: "a", card: "card-a", rating: 3, ago: 90, elapsed: 4000, downloadedAt: "2026-12-01T00:00:00Z" });
  });
  it("reads only whole entries", () => {
    for (const bad of [null, "", "{", "null", JSON.stringify({ ...kept("a", "me", 1), rating: 5 }), JSON.stringify({ ...kept("a", "me", 1), owner: undefined }), JSON.stringify({ ...kept("a", "me", 1), v: 2 }), JSON.stringify({ ...kept("a", "me", 1), at: "x" })]) expect(readRating(bad)).toBeNull();
  });
});

describe("what came of sending", () => {
  it("takes answered ones off the device and counts them once, 'already' as saved", () => {
    for (const id of ["a", "b", "c", "d"]) put(kept(id, "me", NOW));
    settle("me", [{ id: "a", outcome: "saved" }, { id: "b", outcome: "already" }, { id: "c", outcome: "paused" }]);
    expect(waitingRatings("me").map((r) => r.id)).toEqual(["d"]);
    expect(readNews("me")).toEqual({ saved: 2, paused: 1 });
    // another tab answered for the same ones
    settle("me", [{ id: "a", outcome: "saved" }, { id: "c", outcome: "paused" }, { id: "d", outcome: "gone" }]);
    expect(readNews("me")).toEqual({ saved: 2, paused: 1, gone: 1 });
    expect(readNews("them")).toEqual({});
    clearNews("me");
    expect(localStorage.getItem(NEWS_PREFIX + "me")).toBeNull();
  });
  it("says each kind in words", () => {
    expect(newsWords({})).toEqual([]);
    expect(newsWords({ saved: 1 })).toEqual(["1 rating from your offline practice is saved, counted on the day you practised."]);
    expect(newsWords({ saved: 2, reviewed_since: 1, paused: 2, gone: 1, too_old: 2, bad_time: 1 })).toEqual([
      "2 ratings from your offline practice are saved, counted on the day you practised.",
      "1 rating not counted: you reviewed that card after practising offline, and the later review stands.",
      "2 ratings not saved: those cards are paused.",
      "1 rating not saved: that card is deleted or in a book in the bin.",
      "2 ratings not saved: practised more than 30 days ago.",
      "1 rating not saved: this device's clock changed, so the time of the practice can't be trusted.",
    ]);
  });
  it("signing out forgets this person's ratings and notes, nobody else's, and never throws", () => {
    put(kept("a", "me", NOW));
    put(kept("b", "them", NOW));
    localStorage.setItem(NEWS_PREFIX + "me", '{"saved":1}');
    localStorage.setItem(NEWS_PREFIX + "them", '{"saved":1}');
    forgetRatings("me");
    expect(Object.keys(localStorage).sort()).toEqual([RATING_PREFIX + "b", NEWS_PREFIX + "them"].sort());
    const real = Storage.prototype.removeItem;
    Storage.prototype.removeItem = () => {
      throw new Error("denied");
    };
    try {
      put(kept("c", "me", NOW));
      expect(() => forgetRatings("me")).not.toThrow();
    } finally {
      Storage.prototype.removeItem = real;
    }
  });
});
