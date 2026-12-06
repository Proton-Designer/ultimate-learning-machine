import { describe, expect, it } from "vitest";
import {
  VIDEO_LIMITS,
  checkStops,
  clock,
  framePath,
  isWalkKey,
  keyOfVideoPath,
  nudge,
  recorderFormat,
  segmentTo,
  slotFor,
  videoPath,
  videoTypeOf,
} from "../video-stops";

const U = "aaaaaaaa-0000-0000-0000-00000000000a";
const K = "12345678-1234-1234-1234-123456789abc";

describe("video types", () => {
  it("takes mp4, webm and mov by mime or by name, and nothing else", () => {
    expect(videoTypeOf("video/mp4;codecs=avc1")).toBe("video/mp4");
    expect(videoTypeOf("video/webm")).toBe("video/webm");
    expect(videoTypeOf("video/quicktime")).toBe("video/quicktime");
    expect(videoTypeOf("", "IMG_0001.MOV")).toBe("video/quicktime");
    expect(videoTypeOf("application/octet-stream", "walk.m4v")).toBe("video/mp4");
    expect(videoTypeOf("video/x-msvideo", "a.avi")).toBeNull();
  });

  it("asks the recorder for mp4 first, then webm, and gives up on neither", () => {
    expect(recorderFormat((t) => t.startsWith("video/mp4"))).toEqual({ recorderType: "video/mp4;codecs=avc1", type: "video/mp4" });
    expect(recorderFormat((t) => t === "video/webm")).toEqual({ recorderType: "video/webm", type: "video/webm" });
    expect(recorderFormat(() => false)).toBeNull();
    expect(
      recorderFormat(() => {
        throw new Error("no");
      }),
    ).toBeNull();
  });
});

describe("file paths", () => {
  it("puts the video and the frames in the person's own folder, frames named by time", () => {
    expect(videoPath(U, K, "video/mp4")).toBe(`${U}/${K}.mp4`);
    expect(videoPath(U, K, "video/quicktime")).toBe(`${U}/${K}.mov`);
    expect(framePath(U, K, 4200.4)).toBe(`${U}/${K}/4200.jpg`);
  });

  it("reads the key back only from the person's own video path", () => {
    expect(keyOfVideoPath(U, `${U}/${K}.webm`)).toBe(K);
    expect(keyOfVideoPath("someone-else", `${U}/${K}.webm`)).toBeNull();
    expect(keyOfVideoPath(U, `${U}/${K}/1.jpg`)).toBeNull();
    expect(isWalkKey(K)).toBe(true);
    expect(isWalkKey("../x")).toBe(false);
  });
});

describe("stops", () => {
  it("accepts stops inside the video, far enough apart, in any order", () => {
    expect(checkStops([0, 3000, 1500], 10_000)).toBeNull();
    expect(checkStops([10_000], 10_000)).toBeNull();
  });

  it("names each problem", () => {
    expect(checkStops([], 10_000)).toBe("none");
    expect(checkStops([1000, 2000], 10_000)).toBe("too_close");
    expect(checkStops([11_000], 10_000)).toBe("outside");
    expect(checkStops([-1], 10_000)).toBe("outside");
    expect(checkStops([1.5], 10_000)).toBe("not_whole");
    expect(checkStops(Array.from({ length: VIDEO_LIMITS.maxStops + 1 }, (_, i) => i * 2000), 1_000_000)).toBe("too_many");
  });

  it("finds the slot of a new stop, or -1 when it is too close or outside", () => {
    expect(slotFor([2000, 6000], 4000, 10_000)).toBe(1);
    expect(slotFor([2000, 6000], 0, 10_000)).toBe(0);
    expect(slotFor([2000, 6000], 9000, 10_000)).toBe(2);
    expect(slotFor([2000, 6000], 2500, 10_000)).toBe(-1);
    expect(slotFor([], 12_000, 10_000)).toBe(-1);
  });

  it("nudges a stop inside the video and refuses to push it onto a neighbour", () => {
    expect(nudge([2000, 6000], 0, 500, 10_000)).toBe(2500);
    expect(nudge([2000, 6000], 0, -5000, 10_000)).toBe(0);
    expect(nudge([2000, 3600], 0, 500, 10_000)).toBeNull();
    expect(nudge([0, 6000], 0, -500, 10_000)).toBeNull();
    expect(nudge([2000, 10_000], 1, 500, 10_000)).toBeNull();
  });
});

describe("playing to a stop", () => {
  it("walks on from the last stop when the next one is later and near", () => {
    expect(segmentTo(2000, 9000)).toEqual({ from: 2000, to: 9000 });
  });

  it("arrives from a little before the stop otherwise", () => {
    expect(segmentTo(null, 9000)).toEqual({ from: 9000 - VIDEO_LIMITS.arriveMs, to: 9000 });
    expect(segmentTo(9000, 2000)).toEqual({ from: 0, to: 2000 });
    expect(segmentTo(0, 100_000)).toEqual({ from: 100_000 - VIDEO_LIMITS.arriveMs, to: 100_000 });
    expect(segmentTo(null, 1000)).toEqual({ from: 0, to: 1000 });
  });
});

it("shows times as m:ss", () => {
  expect(clock(0)).toBe("0:00");
  expect(clock(65_400)).toBe("1:05");
  expect(clock(-5)).toBe("0:00");
});
