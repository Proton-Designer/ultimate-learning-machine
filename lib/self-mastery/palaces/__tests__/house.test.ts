import { describe, expect, it } from "vitest";
import { CURRENT_HOUSE, HOUSES, houseOf, lookAtFor, placeNames, railBetween, standFor, type Vec2 } from "../house";

const house = CURRENT_HOUSE;
const inside = (p: Vec2, from: Vec2, size: Vec2, margin = 0) =>
  p[0] >= from[0] + margin && p[0] <= from[0] + size[0] - margin && p[1] >= from[1] + margin && p[1] <= from[1] + size[1] - margin;

/** True when segment ab properly crosses segment cd (touching an end counts as crossing). */
function crosses(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  const on = (p: Vec2, q: Vec2, r: Vec2) => Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1]);
  return (o1 === 0 && on(a, b, c)) || (o2 === 0 && on(a, b, d)) || (o3 === 0 && on(c, d, a)) || (o4 === 0 && on(c, d, b));
}

describe("the ULM House, version 1", () => {
  it("has 20 places, 5 per room, walked room by room in the loop's order", () => {
    expect(house.places).toHaveLength(20);
    const rooms = house.places.map((p) => p.room);
    expect(rooms).toEqual(house.rooms.flatMap((r) => Array(5).fill(r.key)));
  });

  it("every key and every name is different", () => {
    expect(new Set(house.places.map((p) => p.key)).size).toBe(20);
    expect(new Set(placeNames(house).map((n) => n.toLowerCase())).size).toBe(20);
    expect(placeNames(house).every((n) => n.length > 0 && n.length <= 80)).toBe(true);
  });

  it("every object stands inside its room", () => {
    for (const p of house.places) {
      const room = house.rooms.find((r) => r.key === p.room)!;
      expect(inside(p.at, room.from, room.size), p.key).toBe(true);
    }
  });

  it("places in one room are clearly apart (at least 1.5 m)", () => {
    for (const a of house.places)
      for (const b of house.places)
        if (a !== b && a.room === b.room) expect(Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]), `${a.key} – ${b.key}`).toBeGreaterThanOrEqual(1.5);
  });

  it("every shape has a size and a colour", () => {
    for (const p of house.places) {
      expect(p.parts.length, p.key).toBeGreaterThan(0);
      for (const part of p.parts) {
        expect(part.size.every((n) => n > 0), p.key).toBe(true);
        expect(part.color).toMatch(/^#[0-9a-f]{6}$/i);
        if (part.opacity !== undefined) expect(part.opacity > 0 && part.opacity <= 1).toBe(true);
      }
    }
  });

  it("each viewer spot is inside the object's room, at eye height, and looks at the object", () => {
    house.places.forEach((p, i) => {
      const room = house.rooms.find((r) => r.key === p.room)!;
      const [x, y, z] = standFor(house, i);
      expect(y).toBe(house.eyeHeight);
      expect(inside([x, z], room.from, room.size, 0.3), p.key).toBe(true);
      expect(lookAtFor(house, i)).toEqual([p.at[0], 1.0, p.at[1]]);
    });
  });

  it("the path between any two places never goes through a wall, either way", () => {
    for (let a = 0; a < 20; a++)
      for (let b = 0; b < 20; b++) {
        const rail = railBetween(house, a, b).map(([x, , z]) => [x, z] as Vec2);
        for (let i = 0; i + 1 < rail.length; i++)
          for (const w of house.walls) expect(crosses(rail[i]!, rail[i + 1]!, w.from, w.to), `${a}→${b} step ${i}`).toBe(false);
      }
  });

  it("a version is found by number; an unknown one is none", () => {
    expect(houseOf(1)).toBe(HOUSES[1]);
    expect(houseOf(2)).toBeNull();
    expect(houseOf(null)).toBeNull();
  });
});
