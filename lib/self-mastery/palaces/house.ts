/**
 * The ULM House (build plan, phase 2): ONE fixed house of 20 places in 4 rooms, the same for everyone. A person learns it once (tour mode) and can
 * then use it as a route like their own kitchen. Pure data and pure helpers: no three.js here, so the server, tests and the 2D floor plan use it too.
 *
 * NEVER change a version after it ships: people have learned it. A new house is a new version (HOUSES gets a new entry, and routes of kind 'house'
 * carry the version they were made from in scene_version).
 *
 * Units are metres. The floor is y = 0; x runs east, z runs south. Rooms are 6 × 6 in a 2 × 2 grid, walked in a loop:
 *
 *        x 0 ─────── 6 ─────── 12
 *   z 0  │   Hall    │ Kitchen  │
 *        │  1–5      ╪  6–10    │
 *   z 6  ├───────────┼────╪─────┤
 *        │  Bedroom  ╪  Living  │
 *        │  16–20    │  11–15   │
 *   z 12 └───────────┴──────────┘     (╪ = doorway)
 *
 * Every object is built from simple shapes (`parts`), so the scene needs no model files to download.
 */

export type Vec3 = readonly [number, number, number];
export type Vec2 = readonly [number, number];

/** One simple shape. `size` is [width, height, depth]; a cylinder or cone is [diameter, height, diameter], a sphere [diameter, diameter, diameter]. */
export interface Part {
  shape: "box" | "cylinder" | "sphere" | "cone";
  size: Vec3;
  /** Centre of the shape, from the place's own point on the floor. */
  at: Vec3;
  color: string;
  /** 0 (clear) to 1 (solid). Default 1. */
  opacity?: number;
}

export type RoomKey = "hall" | "kitchen" | "living" | "bedroom";

export interface Room {
  key: RoomKey;
  name: string;
  /** The room's north-west corner and size on the floor (x, z). */
  from: Vec2;
  size: Vec2;
  floor: string;
  wall: string;
}

export interface HousePlace {
  /** Stable key, never reused for another object. */
  key: string;
  /** What the person calls the place: the route place's name. */
  name: string;
  room: RoomKey;
  /** The object's point on the floor (x, z). */
  at: Vec2;
  /** How it looks. */
  parts: readonly Part[];
}

export interface Wall {
  from: Vec2;
  to: Vec2;
}

export interface House {
  version: number;
  name: string;
  wallHeight: number;
  eyeHeight: number;
  rooms: readonly Room[];
  /** Walls with the doorway gaps already left out. */
  walls: readonly Wall[];
  /** The middle of each doorway, by the two rooms it joins. */
  doorways: readonly { rooms: readonly [RoomKey, RoomKey]; at: Vec2 }[];
  /** The 20 places in walking order. */
  places: readonly HousePlace[];
}

const WOOD = "#8a5a2b";
const DARK_WOOD = "#4a2f1a";
const STEEL = "#b8bec4";

const HOUSE_1: House = {
  version: 1,
  name: "ULM House",
  wallHeight: 2.6,
  eyeHeight: 1.6,
  rooms: [
    { key: "hall", name: "Hall", from: [0, 0], size: [6, 6], floor: "#c9b79c", wall: "#efe6d8" },
    { key: "kitchen", name: "Kitchen", from: [6, 0], size: [6, 6], floor: "#d9d9d9", wall: "#e3f0e6" },
    { key: "living", name: "Living room", from: [6, 6], size: [6, 6], floor: "#a77b4f", wall: "#f3e3d3" },
    { key: "bedroom", name: "Bedroom", from: [0, 6], size: [6, 6], floor: "#b9a7c9", wall: "#e4e8f5" },
  ],
  walls: [
    // outside
    { from: [0, 0], to: [12, 0] },
    { from: [12, 0], to: [12, 12] },
    { from: [0, 12], to: [12, 12] },
    { from: [0, 0], to: [0, 12] },
    // hall | kitchen, doorway z 2–4
    { from: [6, 0], to: [6, 2] },
    { from: [6, 4], to: [6, 6] },
    // kitchen | living, doorway x 8–10
    { from: [6, 6], to: [8, 6] },
    { from: [10, 6], to: [12, 6] },
    // living | bedroom, doorway z 8–10
    { from: [6, 6], to: [6, 8] },
    { from: [6, 10], to: [6, 12] },
    // hall | bedroom: closed
    { from: [0, 6], to: [6, 6] },
  ],
  doorways: [
    { rooms: ["hall", "kitchen"], at: [6, 3] },
    { rooms: ["kitchen", "living"], at: [9, 6] },
    { rooms: ["living", "bedroom"], at: [6, 9] },
  ],
  places: [
    // Hall
    {
      key: "front-door",
      name: "Red front door",
      room: "hall",
      at: [3, 0.15],
      parts: [
        { shape: "box", size: [1.1, 2.1, 0.1], at: [0, 1.05, 0], color: "#b3261e" },
        { shape: "sphere", size: [0.1, 0.1, 0.1], at: [0.4, 1.0, 0.08], color: "#d4af37" },
      ],
    },
    {
      key: "coat-rack",
      name: "Coat rack",
      room: "hall",
      at: [0.6, 1.2],
      parts: [
        { shape: "cylinder", size: [0.08, 1.8, 0.08], at: [0, 0.9, 0], color: DARK_WOOD },
        { shape: "cylinder", size: [0.5, 0.05, 0.5], at: [0, 0.03, 0], color: DARK_WOOD },
        { shape: "box", size: [0.5, 0.8, 0.25], at: [0.15, 1.3, 0], color: "#2e6b3a" },
        { shape: "sphere", size: [0.3, 0.2, 0.3], at: [0, 1.85, 0], color: "#c8a165" },
      ],
    },
    {
      key: "goldfish-bowl",
      name: "Goldfish bowl",
      room: "hall",
      at: [0.7, 4.6],
      parts: [
        { shape: "box", size: [0.8, 0.8, 0.8], at: [0, 0.4, 0], color: WOOD },
        { shape: "sphere", size: [0.6, 0.6, 0.6], at: [0, 1.1, 0], color: "#7fc8ff", opacity: 0.45 },
        { shape: "sphere", size: [0.14, 0.1, 0.08], at: [0.05, 1.08, 0], color: "#ff8a00" },
      ],
    },
    {
      key: "grandfather-clock",
      name: "Grandfather clock",
      room: "hall",
      at: [3, 5.7],
      parts: [
        { shape: "box", size: [0.55, 2.1, 0.4], at: [0, 1.05, 0], color: DARK_WOOD },
        { shape: "cylinder", size: [0.4, 0.04, 0.4], at: [0, 1.7, -0.21], color: "#f5e9c8" },
        { shape: "cylinder", size: [0.18, 0.02, 0.18], at: [0, 0.8, -0.21], color: "#d4af37" },
      ],
    },
    {
      key: "umbrella-stand",
      name: "Yellow umbrella stand",
      room: "hall",
      at: [5.2, 4.9],
      parts: [
        { shape: "cylinder", size: [0.4, 0.6, 0.4], at: [0, 0.3, 0], color: "#f2c200" },
        { shape: "cylinder", size: [0.04, 0.9, 0.04], at: [0.08, 0.9, 0], color: "#1f3fbf" },
        { shape: "cone", size: [0.5, 0.3, 0.5], at: [0.08, 1.45, 0], color: "#1f3fbf" },
      ],
    },
    // Kitchen
    {
      key: "fridge",
      name: "Fridge",
      room: "kitchen",
      at: [7, 0.45],
      parts: [
        { shape: "box", size: [0.8, 1.9, 0.7], at: [0, 0.95, 0], color: "#f4f6f8" },
        { shape: "box", size: [0.04, 0.5, 0.04], at: [0.3, 1.3, 0.37], color: STEEL },
      ],
    },
    {
      key: "stove",
      name: "Stove",
      room: "kitchen",
      at: [9.2, 0.4],
      parts: [
        { shape: "box", size: [0.8, 0.9, 0.65], at: [0, 0.45, 0], color: "#222222" },
        { shape: "cylinder", size: [0.22, 0.02, 0.22], at: [-0.2, 0.91, -0.12], color: "#d8352a" },
        { shape: "cylinder", size: [0.22, 0.02, 0.22], at: [0.2, 0.91, -0.12], color: "#d8352a" },
        { shape: "cylinder", size: [0.22, 0.02, 0.22], at: [-0.2, 0.91, 0.14], color: "#d8352a" },
        { shape: "cylinder", size: [0.22, 0.02, 0.22], at: [0.2, 0.91, 0.14], color: "#d8352a" },
      ],
    },
    {
      key: "sink",
      name: "Sink",
      room: "kitchen",
      at: [11.55, 2],
      parts: [
        { shape: "box", size: [0.65, 0.9, 1.0], at: [0, 0.45, 0], color: "#e8e1d3" },
        { shape: "box", size: [0.45, 0.06, 0.6], at: [0, 0.92, 0], color: STEEL },
        { shape: "cylinder", size: [0.04, 0.35, 0.04], at: [0.22, 1.1, 0], color: STEEL },
      ],
    },
    {
      key: "watermelon-table",
      name: "Table with a watermelon",
      room: "kitchen",
      at: [10, 4],
      parts: [
        { shape: "box", size: [1.2, 0.06, 0.8], at: [0, 0.75, 0], color: WOOD },
        { shape: "cylinder", size: [0.08, 0.72, 0.08], at: [-0.5, 0.36, -0.3], color: WOOD },
        { shape: "cylinder", size: [0.08, 0.72, 0.08], at: [0.5, 0.36, -0.3], color: WOOD },
        { shape: "cylinder", size: [0.08, 0.72, 0.08], at: [-0.5, 0.36, 0.3], color: WOOD },
        { shape: "cylinder", size: [0.08, 0.72, 0.08], at: [0.5, 0.36, 0.3], color: WOOD },
        { shape: "sphere", size: [0.5, 0.4, 0.4], at: [0, 0.98, 0], color: "#2f8f2f" },
      ],
    },
    {
      key: "trash-can",
      name: "Green trash can",
      room: "kitchen",
      at: [6.6, 5.2],
      parts: [
        { shape: "cylinder", size: [0.5, 0.75, 0.5], at: [0, 0.375, 0], color: "#3b7d3b" },
        { shape: "cylinder", size: [0.55, 0.05, 0.55], at: [0, 0.78, 0], color: "#2a5a2a" },
      ],
    },
    // Living room
    {
      key: "piano",
      name: "Black piano",
      room: "living",
      at: [11.4, 7.4],
      parts: [
        { shape: "box", size: [0.7, 1.3, 1.5], at: [0, 0.65, 0], color: "#111111" },
        { shape: "box", size: [0.25, 0.04, 1.3], at: [-0.45, 0.75, 0], color: "#f7f7f7" },
      ],
    },
    {
      key: "tv",
      name: "Big TV",
      room: "living",
      at: [11.7, 10.4],
      parts: [
        { shape: "box", size: [0.5, 0.5, 1.4], at: [0, 0.25, 0], color: DARK_WOOD },
        { shape: "box", size: [0.06, 0.8, 1.4], at: [0, 0.95, 0], color: "#0b0b14" },
      ],
    },
    {
      key: "red-sofa",
      name: "Red sofa",
      room: "living",
      at: [9.3, 11.45],
      parts: [
        { shape: "box", size: [2.0, 0.45, 0.85], at: [0, 0.23, 0], color: "#c0262d" },
        { shape: "box", size: [2.0, 0.5, 0.2], at: [0, 0.7, 0.33], color: "#a01d23" },
        { shape: "box", size: [0.2, 0.3, 0.85], at: [-0.95, 0.55, 0], color: "#a01d23" },
        { shape: "box", size: [0.2, 0.3, 0.85], at: [0.95, 0.55, 0], color: "#a01d23" },
      ],
    },
    {
      key: "fireplace",
      name: "Fireplace",
      room: "living",
      at: [6.9, 11.65],
      parts: [
        { shape: "box", size: [1.3, 1.1, 0.5], at: [0, 0.55, 0], color: "#8c8c8c" },
        { shape: "box", size: [0.7, 0.55, 0.1], at: [0, 0.35, -0.22], color: "#1a1a1a" },
        { shape: "cone", size: [0.35, 0.45, 0.35], at: [0, 0.3, -0.1], color: "#ff7a1a" },
      ],
    },
    {
      key: "cactus",
      name: "Cactus in a pot",
      room: "living",
      at: [6.6, 6.7],
      parts: [
        { shape: "cylinder", size: [0.4, 0.35, 0.4], at: [0, 0.18, 0], color: "#c4622d" },
        { shape: "cylinder", size: [0.22, 1.0, 0.22], at: [0, 0.85, 0], color: "#3f8f4f" },
        { shape: "cylinder", size: [0.12, 0.35, 0.12], at: [0.18, 0.95, 0], color: "#3f8f4f" },
      ],
    },
    // Bedroom
    {
      key: "bed",
      name: "Blue bed",
      room: "bedroom",
      at: [4.6, 10.6],
      parts: [
        { shape: "box", size: [1.5, 0.5, 2.1], at: [0, 0.25, 0], color: "#2b5fb3" },
        { shape: "box", size: [1.5, 0.9, 0.1], at: [0, 0.45, 1.05], color: DARK_WOOD },
        { shape: "box", size: [0.6, 0.15, 0.4], at: [0, 0.58, 0.75], color: "#ffffff" },
      ],
    },
    {
      key: "wardrobe",
      name: "Wardrobe",
      room: "bedroom",
      at: [1, 11.65],
      parts: [
        { shape: "box", size: [1.4, 2.2, 0.6], at: [0, 1.1, 0], color: WOOD },
        { shape: "box", size: [0.02, 2.0, 0.02], at: [0, 1.1, -0.31], color: DARK_WOOD },
      ],
    },
    {
      key: "mirror",
      name: "Tall mirror",
      room: "bedroom",
      at: [0.1, 8.8],
      parts: [
        { shape: "box", size: [0.06, 1.8, 0.8], at: [0, 1.0, 0], color: "#d4af37" },
        { shape: "box", size: [0.07, 1.65, 0.65], at: [0.01, 1.0, 0], color: "#cfe8f5" },
      ],
    },
    {
      key: "desk-lamp",
      name: "Desk with a lamp",
      room: "bedroom",
      at: [1.8, 6.45],
      parts: [
        { shape: "box", size: [1.2, 0.75, 0.6], at: [0, 0.375, 0], color: "#f0f0f0" },
        { shape: "cylinder", size: [0.04, 0.45, 0.04], at: [0.4, 0.98, 0], color: "#333333" },
        { shape: "cone", size: [0.3, 0.2, 0.3], at: [0.4, 1.25, 0], color: "#ffd23f" },
      ],
    },
    {
      key: "teddy-bear",
      name: "Giant teddy bear",
      room: "bedroom",
      at: [5.2, 7.2],
      parts: [
        { shape: "sphere", size: [0.8, 0.9, 0.7], at: [0, 0.45, 0], color: "#9b6a3c" },
        { shape: "sphere", size: [0.55, 0.55, 0.55], at: [0, 1.1, 0], color: "#9b6a3c" },
        { shape: "sphere", size: [0.18, 0.18, 0.18], at: [-0.22, 1.35, 0], color: "#7a5230" },
        { shape: "sphere", size: [0.18, 0.18, 0.18], at: [0.22, 1.35, 0], color: "#7a5230" },
      ],
    },
  ],
};

/** Every version that ever shipped, by number. Never edit one; add the next. */
export const HOUSES: Readonly<Record<number, House>> = { 1: HOUSE_1 };
export const CURRENT_HOUSE = HOUSE_1;

export const houseOf = (version: number | null | undefined): House | null => (version != null ? (HOUSES[version] ?? null) : null);

const roomOf = (house: House, key: RoomKey): Room => house.rooms.find((r) => r.key === key)!;
const centreOf = (room: Room): Vec2 => [room.from[0] + room.size[0] / 2, room.from[1] + room.size[1] / 2];

/** How far in front of an object the viewer stands, in metres. */
export const STAND_BACK = 1.6;

/**
 * Where the viewer stands to look at a place: STAND_BACK metres from the object towards the middle of its room (or at the middle, if the object is
 * closer to it than that), at eye height.
 */
export function standFor(house: House, index: number): Vec3 {
  const place = house.places[index]!;
  const [cx, cz] = centreOf(roomOf(house, place.room));
  const dx = cx - place.at[0];
  const dz = cz - place.at[1];
  const length = Math.hypot(dx, dz);
  const step = Math.min(STAND_BACK, length);
  const [x, z] = length === 0 ? [cx, cz] : [place.at[0] + (dx / length) * step, place.at[1] + (dz / length) * step];
  return [x, house.eyeHeight, z];
}

/** What the viewer looks at, at a place: the object, a little below eye height. */
export const lookAtFor = (house: House, index: number): Vec3 => {
  const place = house.places[index]!;
  return [place.at[0], 1.0, place.at[1]];
};

/**
 * The points the viewer passes going from place `from` to place `to` (either way), on the floor at eye height: the first stand, the room centres and
 * doorways between, the last stand. Rooms are walked in their loop order (hall, kitchen, living, bedroom), so the path never goes through a wall.
 */
export function railBetween(house: House, from: number, to: number): Vec3[] {
  const a = house.places[from]!;
  const b = house.places[to]!;
  const order = house.rooms.map((r) => r.key);
  const ia = order.indexOf(a.room);
  const ib = order.indexOf(b.room);
  const points: Vec3[] = [standFor(house, from)];
  const y = house.eyeHeight;
  const dir = ib >= ia ? 1 : -1;
  for (let r = ia; r !== ib; r += dir) {
    const here = order[r]!;
    const next = order[r + dir]!;
    const door = house.doorways.find((d) => d.rooms.includes(here) && d.rooms.includes(next));
    if (!door) throw new Error(`no doorway between ${here} and ${next}`);
    const [hx, hz] = centreOf(roomOf(house, here));
    const [nx, nz] = centreOf(roomOf(house, next));
    points.push([hx, y, hz], [door.at[0], y, door.at[1]], [nx, y, nz]);
  }
  points.push(standFor(house, to));
  return points;
}

/** The route place names of a house, in walking order: what a route of kind 'house' holds. */
export const placeNames = (house: House): string[] => house.places.map((p) => p.name);

/**
 * What the house view shows at one place. The 3D scene and the 2D floor plan take the same cards, so tour, walk and recall work in both. `hidden`
 * means the card is there but NOTHING of it is shown yet, neither title nor lines (recall: the title is the answer); the view shows "?".
 */
export interface HouseCard {
  title: string;
  lines: readonly string[];
  hidden?: boolean;
}

/** The props of components/palaces/house-view.tsx, the one component every house screen uses. */
export interface HouseViewProps {
  house: House;
  /** The place being looked at (index into house.places). */
  at: number;
  /** One card per place, or null for none; the card at `at` is the one shown large. */
  cards: readonly (HouseCard | null)[];
  /** Asked to move to a place (a tap on a glowing place, an arrow key). The screen decides whether to allow it. */
  onSelect: (index: number) => void;
  /** Accessible label for the whole view. */
  label: string;
}
