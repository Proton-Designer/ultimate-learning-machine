// @vitest-environment node
import { describe, expect, it } from "vitest";
import { anchorBefore, fitWithin, insertIndex, isPhotoStop, maxPlacesFor, newStopNames, photoKeyOf, photoPath, takesPhotos, videoRouteOrder } from "../photo-stops";
import { isImageFile } from "../photo-files";

const U = "aaaaaaaa-0000-0000-0000-00000000000a";
const K = "12345678-1234-1234-1234-123456789abc";

describe("scaling a photo down", () => {
  it("keeps the longer side at most 1280 and the shape the same", () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1280, height: 960 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 960, height: 1280 });
    expect(fitWithin(2000, 2000, 1000)).toEqual({ width: 1000, height: 1000 });
  });
  it("never makes a small photo larger, and survives a size it can't read", () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(10000, 3)).toEqual({ width: 1280, height: 1 });
    expect(fitWithin(0, 0)).toEqual({ width: 1280, height: 1280 });
  });
  it("takes any picture type, and nothing else", () => {
    expect(isImageFile({ type: "image/heic" })).toBe(true);
    expect(isImageFile({ type: "image/jpeg" })).toBe(true);
    expect(isImageFile({ type: "", name: "IMG_1.HEIC" })).toBe(true);
    expect(isImageFile({ type: "video/mp4" })).toBe(false);
    expect(isImageFile({ type: "application/pdf", name: "a.jpg" })).toBe(false);
  });
});

describe("photo files and stops", () => {
  it("live in the person's own photos folder", () => {
    expect(photoPath(U, K)).toBe(`${U}/photos/${K}.jpg`);
    expect(photoKeyOf(U, `${U}/photos/${K}.jpg`)).toBe(K);
    expect(photoKeyOf("someone-else", `${U}/photos/${K}.jpg`)).toBeNull();
    expect(photoKeyOf(U, `${U}/${K}/2000.jpg`)).toBeNull();
    expect(photoKeyOf(U, `${U}/photos/../x.jpg`)).toBeNull();
    expect(photoKeyOf(U, null)).toBeNull();
  });
  it("a photo stop has a frame and no time", () => {
    expect(isPhotoStop({ atMs: null, stillPath: "x" })).toBe(true);
    expect(isPhotoStop({ atMs: 2000, stillPath: "x" })).toBe(false);
    expect(isPhotoStop({ atMs: null, stillPath: null })).toBe(false);
  });
  it("go on own, body, car and video routes, never a house; a video route keeps its 60", () => {
    expect(["own", "body", "car", "video"].every(takesPhotos)).toBe(true);
    expect(takesPhotos("house")).toBe(false);
    expect(maxPlacesFor("video")).toBe(60);
    expect(maxPlacesFor("own")).toBe(200);
  });
});

describe("where new stops go and what they are called", () => {
  it("names them Stop N from after the route's length, skipping taken names", () => {
    expect(newStopNames(["Door", "Fridge"], 2)).toEqual(["Stop 3", "Stop 4"]);
    expect(newStopNames(["Door", "stop 2"], 2)).toEqual(["Stop 3", "Stop 4"]);
    expect(newStopNames(["Stop 2", "Stop 3"], 1)).toEqual(["Stop 4"]);
    expect(newStopNames([], 1)).toEqual(["Stop 1"]);
  });
  it("puts them right after their place, at the start for null, at the end for an unknown id", () => {
    expect(insertIndex(["a", "b", "c"], "a")).toBe(1);
    expect(insertIndex(["a", "b", "c"], null)).toBe(0);
    expect(insertIndex(["a", "b", "c"], "zzz")).toBe(3);
  });
  it("anchors a list position on the nearest saved place before it", () => {
    const rows = [{ id: "a" }, {}, { id: "b" }, {}];
    expect(anchorBefore(rows, 0)).toBeNull();
    expect(anchorBefore(rows, 2)).toBe("a");
    expect(anchorBefore(rows, 4)).toBe("b");
    expect(anchorBefore([{}, {}], 2)).toBeNull();
  });
  it("on a video route, photo stops keep their slots and video stops go in time order", () => {
    const order = videoRouteOrder([
      { n: "v9", atMs: 9000 },
      { n: "photo", atMs: null },
      { n: "v2", atMs: 2000 },
    ]);
    expect(order.map((s) => s.n)).toEqual(["v2", "photo", "v9"]);
  });
});
