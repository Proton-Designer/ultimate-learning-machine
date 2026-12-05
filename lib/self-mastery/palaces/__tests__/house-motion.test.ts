import { describe, expect, it } from "vitest";
import { CURRENT_HOUSE, railBetween, type Vec3 } from "../house";
import { easeInOut, lerpAngle, pitchTo, pointAlong, polylineLength, wallFaces, yawTo } from "../house-motion";

const close = (a: Vec3, b: Vec3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

describe("polylineLength", () => {
  it("adds the length of every segment", () => {
    expect(polylineLength([[0, 0, 0], [3, 0, 4], [3, 0, 10]])).toBeCloseTo(11);
  });
  it("is 0 for one point or none", () => {
    expect(polylineLength([])).toBe(0);
    expect(polylineLength([[1, 2, 3]])).toBe(0);
  });
});

describe("pointAlong", () => {
  const line: Vec3[] = [[0, 0, 0], [4, 0, 0], [4, 0, 4]];
  it("finds the point by distance, across segments", () => {
    close(pointAlong(line, 0), [0, 0, 0]);
    close(pointAlong(line, 0.25), [2, 0, 0]);
    close(pointAlong(line, 0.5), [4, 0, 0]);
    close(pointAlong(line, 0.75), [4, 0, 2]);
    close(pointAlong(line, 1), [4, 0, 4]);
  });
  it("clamps t to 0–1", () => {
    close(pointAlong(line, -1), [0, 0, 0]);
    close(pointAlong(line, 2), [4, 0, 4]);
  });
  it("handles a single point and repeated points", () => {
    close(pointAlong([[1, 1, 1]], 0.5), [1, 1, 1]);
    close(pointAlong([[0, 0, 0], [0, 0, 0], [2, 0, 0]], 0.5), [1, 0, 0]);
  });
  it("throws on no points", () => {
    expect(() => pointAlong([], 0.5)).toThrow();
  });
  it("walks a real rail from its first stand to its last", () => {
    const rail = railBetween(CURRENT_HOUSE, 0, 19);
    close(pointAlong(rail, 0), rail[0]!);
    close(pointAlong(rail, 1), rail[rail.length - 1]!);
  });
});

describe("easeInOut", () => {
  it("starts at 0, ends at 1, is 0.5 halfway and is symmetric", () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.5)).toBeCloseTo(0.5);
    expect(easeInOut(0.2) + easeInOut(0.8)).toBeCloseTo(1);
  });
  it("starts and ends slowly, and never goes back", () => {
    expect(easeInOut(0.1)).toBeLessThan(0.1);
    expect(easeInOut(0.9)).toBeGreaterThan(0.9);
    let last = 0;
    for (let t = 0; t <= 1; t += 0.05) {
      expect(easeInOut(t)).toBeGreaterThanOrEqual(last);
      last = easeInOut(t);
    }
  });
  it("clamps", () => {
    expect(easeInOut(-1)).toBe(0);
    expect(easeInOut(3)).toBe(1);
  });
});

describe("yawTo and pitchTo", () => {
  const o: Vec3 = [0, 1.6, 0];
  it("uses the three.js yaw: 0 looks north (-z), positive turns left (west)", () => {
    expect(yawTo(o, [0, 1, -5])).toBeCloseTo(0);
    expect(yawTo(o, [-5, 1, 0])).toBeCloseTo(Math.PI / 2);
    expect(yawTo(o, [5, 1, 0])).toBeCloseTo(-Math.PI / 2);
    expect(Math.abs(yawTo(o, [0, 1, 5]))).toBeCloseTo(Math.PI);
  });
  it("the yaw really points the camera's forward (-z) at the target", () => {
    const target: Vec3 = [3, 1, -2];
    const yaw = yawTo(o, target);
    // forward (0, 0, -1) turned by yaw about y
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const len = Math.hypot(target[0], target[2]);
    expect(fx).toBeCloseTo(target[0] / len);
    expect(fz).toBeCloseTo(target[2] / len);
  });
  it("pitch looks down at a lower target", () => {
    expect(pitchTo(o, [0, 1.6, -3])).toBeCloseTo(0);
    expect(pitchTo(o, [0, 0.6, -1])).toBeCloseTo(-Math.PI / 4);
  });
});

describe("lerpAngle", () => {
  it("turns the short way round", () => {
    expect(lerpAngle(0, Math.PI / 2, 0.5)).toBeCloseTo(Math.PI / 4);
    // 170° to -170° is a 20° turn through 180°, not 340° back.
    const a = (170 * Math.PI) / 180;
    const b = (-170 * Math.PI) / 180;
    expect(lerpAngle(a, b, 0.5)).toBeCloseTo(Math.PI);
    expect(lerpAngle(a, b, 1) - b).toBeCloseTo(2 * Math.PI);
  });
});

describe("wallFaces", () => {
  const faces = wallFaces(CURRENT_HOUSE);
  it("paints inner walls on both sides and outside walls on the inside only, split per room", () => {
    // 4 outside walls, each along 2 rooms (inside faces only) + 7 inner walls (2 faces each)
    expect(faces).toHaveLength(4 * 2 + 7 * 2);
    const north = faces.filter((f) => Math.abs(f.centre[2]) < 0.1);
    expect(north.map((f) => f.color).sort()).toEqual(["#e3f0e6", "#efe6d8"]);
    for (const f of north) expect(f.length).toBeCloseTo(6 + 0.12);
    expect(north.every((f) => f.centre[2] > 0)).toBe(true);
  });
  it("uses the wall colour of the room each face looks into", () => {
    const colours = new Set(CURRENT_HOUSE.rooms.map((r) => r.wall));
    for (const f of faces) expect(colours.has(f.color)).toBe(true);
    const hallKitchen = faces.filter((f) => Math.abs(f.centre[0] - 6) < 0.1 && f.centre[2] < 2);
    expect(new Set(hallKitchen.map((f) => f.color))).toEqual(new Set(["#efe6d8", "#e3f0e6"]));
  });
  it("stands each face on the floor at wall height", () => {
    for (const f of faces) {
      expect(f.height).toBe(CURRENT_HOUSE.wallHeight);
      expect(f.centre[1]).toBeCloseTo(CURRENT_HOUSE.wallHeight / 2);
    }
  });
});
