/**
 * Motion maths for the ULM House scene (components/palaces/house/scene.tsx): gliding along a rail and turning to face a place. Pure functions, no
 * three.js, so they are unit tested in Node.
 *
 * Yaw follows three.js: an angle about the y axis, 0 looks along -z (north), a positive yaw turns left (towards -x).
 */

import type { House, Room, Vec3 } from "./house";

const dist = (a: Vec3, b: Vec3) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

/** The total length of a polyline. 0 for fewer than two points. */
export function polylineLength(points: readonly Vec3[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1]!, points[i]!);
  return total;
}

/** The point at fraction t (clamped to 0–1) of the way along a polyline, by distance. */
export function pointAlong(points: readonly Vec3[], t: number): Vec3 {
  if (points.length === 0) throw new Error("pointAlong: no points");
  if (points.length === 1) return points[0]!;
  const f = Math.min(1, Math.max(0, t));
  const total = polylineLength(points);
  if (total === 0 || f === 0) return points[0]!;
  if (f === 1) return points[points.length - 1]!;
  let left = total * f;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const d = dist(a, b);
    if (left <= d) {
      const k = d === 0 ? 0 : left / d;
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    }
    left -= d;
  }
  return points[points.length - 1]!;
}

/** Ease-in-out (cubic): slow start, slow end. 0 → 0, 0.5 → 0.5, 1 → 1; t is clamped to 0–1. */
export function easeInOut(t: number): number {
  const f = Math.min(1, Math.max(0, t));
  return f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2;
}

/** The yaw (radians, three.js convention, -π to π) that looks from `from` towards `target` on the floor plane. */
export function yawTo(from: Vec3, target: Vec3): number {
  return Math.atan2(from[0] - target[0], from[2] - target[2]);
}

/** The pitch (radians, up is positive) that looks from `from` towards `target`. */
export function pitchTo(from: Vec3, target: Vec3): number {
  const flat = Math.hypot(target[0] - from[0], target[2] - from[2]);
  return Math.atan2(target[1] - from[1], flat);
}

/** Turn from angle a to angle b by fraction t, the short way round. */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

/** One painted side of a wall: a thin box (centre, length along the wall, turn about y) in the colour of the room it faces. */
export interface WallFace {
  centre: Vec3;
  length: number;
  thickness: number;
  height: number;
  /** Rotation about y, radians. */
  turn: number;
  color: string;
}

/** The part (t0..t1 of 0..1) of the segment p + t·d that lies inside the room's rectangle, or null. */
function clip(room: Room, px: number, pz: number, dx: number, dz: number): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const slabs: [number, number, number, number][] = [
    [px, dx, room.from[0], room.from[0] + room.size[0]],
    [pz, dz, room.from[1], room.from[1] + room.size[1]],
  ];
  for (const [p, d, lo, hi] of slabs) {
    if (d === 0) {
      if (p <= lo || p >= hi) return null;
      continue;
    }
    const a = (lo - p) / d;
    const b = (hi - p) / d;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  return t1 - t0 > 1e-6 ? [t0, t1] : null;
}

/**
 * The walls as thin painted boxes. Each side of a wall segment is painted in the wall colour of the room it faces, split where it passes from one room
 * to the next, so a wall between two rooms looks different from each side. Outside walls get their inside faces only.
 */
export function wallFaces(house: House, thickness = 0.06): WallFace[] {
  const faces: WallFace[] = [];
  for (const wall of house.walls) {
    const dx = wall.to[0] - wall.from[0];
    const dz = wall.to[1] - wall.from[1];
    const length = Math.hypot(dx, dz);
    if (length === 0) continue;
    // Normal on the floor plane.
    const nx = -dz / length;
    const nz = dx / length;
    for (const side of [1, -1]) {
      for (const room of house.rooms) {
        // Which part of this side looks into this room: test the segment pushed a little into the room.
        const span = clip(room, wall.from[0] + nx * side * 0.2, wall.from[1] + nz * side * 0.2, dx, dz);
        if (!span) continue;
        const mid = (span[0] + span[1]) / 2;
        const off = (thickness / 2) * side;
        faces.push({
          centre: [wall.from[0] + dx * mid + nx * off, house.wallHeight / 2, wall.from[1] + dz * mid + nz * off],
          // A little longer than the piece so corners close.
          length: (span[1] - span[0]) * length + thickness * 2,
          thickness,
          height: house.wallHeight,
          turn: -Math.atan2(dz, dx),
          color: room.wall,
        });
      }
    }
  }
  return faces;
}
