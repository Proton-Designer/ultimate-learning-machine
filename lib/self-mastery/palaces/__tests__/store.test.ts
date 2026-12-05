// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { HOUSE_LOCKED, HOUSE_NOT_LEARNED, LIMITS, createPalace, ensureHouseRoute, markHouseLearned, renameRoute, listDuePalaces, listMissedPlaces, createRoute, fitText, listPalaces, listRoutes, loadPalace, moveSpot, placeItems, readOwnList, recordLearnWalk, recordRecallWalk, saveRoutePlaces, saveSpot } from "../store";
import { CURRENT_HOUSE, placeNames } from "../house";

type Call = [string, string, unknown[]];
/** Each table answers from its own list of replies, in order; every call is recorded with its table. */
function fakeClient(replies: Record<string, { data?: unknown; error: unknown }[]>) {
  const calls: Call[] = [];
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    for (const name of ["select", "eq", "in", "is", "order", "limit", "insert", "upsert", "update", "delete", "single", "maybeSingle"]) {
      builder[name] = (...args: unknown[]) => {
        calls.push([table, name, args]);
        return builder;
      };
    }
    builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(replies[table]?.shift() ?? { data: [], error: null }).then(resolve);
    return builder;
  });
  return { client: { from } as never, calls };
}
const args = (calls: Call[], table: string, name: string) => calls.filter(([t, n]) => t === table && n === name).map(([, , a]) => a);
const routeRow = { id: "r1", name: "Kitchen", kind: "own", scene_version: null, learned_at: null };
const places = [
  { id: "p1", position: 1, name: "Washing machine", note: "" },
  { id: "p2", position: 2, name: "Fridge", note: "" },
];

describe("placing items", () => {
  it("one item per place, in order; items past the last place wait without one", () => {
    expect(placeItems(["p1", "p2"], ["a", "b", "c"])).toEqual([
      { placeId: "p1", item: "a" },
      { placeId: "p2", item: "b" },
      { placeId: null, item: "c" },
    ]);
    expect(placeItems(["p1", "p2"], ["a"])).toEqual([{ placeId: "p1", item: "a" }]);
    expect(placeItems([], ["a"])).toEqual([{ placeId: null, item: "a" }]);
  });

  it("text is trimmed, cut to the limit and cleaned of what the database refuses", () => {
    expect(fitText("  Fridge \u0000 ", 80)).toBe("Fridge");
    expect(fitText("x".repeat(100), 80)).toHaveLength(80);
    expect(fitText(`${"a".repeat(79)}😀`, 80)).toBe("a".repeat(79));
  });
});

describe("routes", () => {
  it("a new route: the route, then its places numbered from 1, empty ones left out", async () => {
    const { client, calls } = fakeClient({ routes: [{ data: { id: "r1" }, error: null }], route_places: [{ error: null }] });
    expect(await createRoute(client, "u1", { name: " Kitchen ", places: ["Washing machine", "  ", "Fridge"] })).toBe("r1");
    expect(args(calls, "routes", "insert")).toEqual([[{ user_id: "u1", name: "Kitchen", kind: "own" }]]);
    expect(args(calls, "route_places", "insert")).toEqual([
      [
        [
          { user_id: "u1", route_id: "r1", position: 1, name: "Washing machine" },
          { user_id: "u1", route_id: "r1", position: 2, name: "Fridge" },
        ],
      ],
    ]);
  });

  it("if the places are refused, the route is removed again and the error goes up", async () => {
    const { client, calls } = fakeClient({ routes: [{ data: { id: "r1" }, error: null }, { error: null }], route_places: [{ error: { code: "23514" } }] });
    await expect(createRoute(client, "u1", { name: "Kitchen", places: ["Fridge"] })).rejects.toEqual({ code: "23514" });
    expect(args(calls, "routes", "delete")).toHaveLength(1);
    expect(args(calls, "routes", "eq")).toEqual([
      ["user_id", "u1"],
      ["id", "r1"],
    ]);
  });

  it("no name, or too many places: refused before anything is sent", async () => {
    const { client, calls } = fakeClient({});
    await expect(createRoute(client, "u1", { name: "  ", places: [] })).rejects.toThrow(/name/);
    await expect(createRoute(client, "u1", { name: "Big", places: Array.from({ length: LIMITS.places + 1 }, (_, i) => `p${i}`) })).rejects.toThrow(/at most/);
    expect(calls).toEqual([]);
  });

  it("saving places: removed ones go, kept ones move, new ones are added, numbered in the new order", async () => {
    const { client, calls } = fakeClient({ route_places: [{ data: [{ id: "p1" }, { id: "p2" }, { id: "p3" }], error: null }, { error: null }, { error: null }, { error: null }] });
    await saveRoutePlaces(client, "u1", "r1", [{ id: "p3", name: "Stove" }, { name: "Sink" }, { id: "p1", name: "Washer" }]);
    expect(args(calls, "route_places", "in")).toEqual([["id", ["p2"]]]);
    expect(args(calls, "route_places", "upsert")).toEqual([
      [
        [
          { id: "p3", user_id: "u1", route_id: "r1", position: 1, name: "Stove", note: "" },
          { id: "p1", user_id: "u1", route_id: "r1", position: 3, name: "Washer", note: "" },
        ],
        { onConflict: "id" },
      ],
    ]);
    expect(args(calls, "route_places", "insert")).toEqual([[[{ user_id: "u1", route_id: "r1", position: 2, name: "Sink", note: "" }]]]);
  });

  it("the list asks for the person's own routes and counts their places; before the database file, it says not set up", async () => {
    const { client, calls } = fakeClient({
      routes: [{ data: [{ id: "r1", name: "Kitchen", kind: "own" }, { id: "r2", name: "Body", kind: "body" }], error: null }],
      route_places: [{ data: [{ route_id: "r1" }, { route_id: "r1" }], error: null }],
    });
    expect(await listRoutes(client, "u1")).toEqual({
      available: true,
      routes: [
        { id: "r1", name: "Kitchen", kind: "own", placeCount: 2, learnedAt: null },
        { id: "r2", name: "Body", kind: "body", placeCount: 0, learnedAt: null },
      ],
    });
    expect(args(calls, "routes", "eq")).toEqual([["user_id", "u1"]]);
    const missing = fakeClient({ routes: [{ data: null, error: { code: "PGRST205" } }] });
    expect(await listRoutes(missing.client, "u1")).toEqual({ available: false, routes: [] });
  });
});

describe("palaces", () => {
  it("from a book: items land on the route's places in order, with their lessons; the extra one waits", async () => {
    const { client, calls } = fakeClient({
      routes: [{ data: routeRow, error: null }],
      route_places: [{ data: places, error: null }],
      palaces: [{ data: { id: "pal1" }, error: null }],
      palace_spots: [{ error: null }],
    });
    const items = [
      { item: "Attitude", lessonId: "l1" },
      { item: "Priorities", detail: "write them down", lessonId: "l2" },
      { item: "Health", lessonId: "l3" },
    ];
    expect(await createPalace(client, "u1", { routeId: "r1", title: "Today Matters", source: "book", bookId: "b1", items })).toBe("pal1");
    expect(args(calls, "palaces", "insert")).toEqual([[{ user_id: "u1", route_id: "r1", title: "Today Matters", source: "book", book_id: "b1", keep: false }]]);
    expect(args(calls, "palace_spots", "insert")[0]![0]).toEqual([
      { user_id: "u1", palace_id: "pal1", route_id: "r1", place_id: "p1", lesson_id: "l1", item: "Attitude", detail: "" },
      { user_id: "u1", palace_id: "pal1", route_id: "r1", place_id: "p2", lesson_id: "l2", item: "Priorities", detail: "write them down" },
      { user_id: "u1", palace_id: "pal1", route_id: "r1", place_id: null, lesson_id: "l3", item: "Health", detail: "" },
    ]);
  });

  it("an own list has no book, and a book palace must name one: refused before anything is sent", async () => {
    const { client, calls } = fakeClient({});
    await expect(createPalace(client, "u1", { routeId: "r1", title: "Speech", source: "own", bookId: "b1", items: [] })).rejects.toThrow(/book/);
    await expect(createPalace(client, "u1", { routeId: "r1", title: "Book", source: "book", items: [] })).rejects.toThrow(/book/);
    await expect(createPalace(client, "u1", { routeId: "r1", title: " ", source: "own", items: [] })).rejects.toThrow(/title/);
    expect(calls).toEqual([]);
  });

  it("if the items are refused, the palace is removed again", async () => {
    const { client, calls } = fakeClient({
      routes: [{ data: routeRow, error: null }],
      route_places: [{ data: places, error: null }],
      palaces: [{ data: { id: "pal1" }, error: null }, { error: null }],
      palace_spots: [{ error: { code: "23503" } }],
    });
    await expect(createPalace(client, "u1", { routeId: "r1", title: "Milk run", source: "own", items: [{ item: "Milk" }] })).rejects.toEqual({ code: "23503" });
    expect(args(calls, "palaces", "delete")).toHaveLength(1);
  });

  it("someone else's route, or none: no palace is made", async () => {
    const { client, calls } = fakeClient({ routes: [{ data: null, error: null }] });
    await expect(createPalace(client, "u1", { routeId: "r9", title: "Milk run", source: "own", items: [{ item: "Milk" }] })).rejects.toThrow(/no such route/);
    expect(args(calls, "palaces", "insert")).toEqual([]);
  });

  it("a palace reads its places in route order, each with its item or none, and the items waiting for a place", async () => {
    const spot = (id: string, place: string | null, item: string) => ({ id, place_id: place, lesson_id: null, item, detail: "", image: "", image_by: null, palace_id: "pal1", route_id: "r1", user_id: "u1" });
    const { client } = fakeClient({
      palaces: [{ data: { id: "pal1", route_id: "r1", title: "T", source: "own", book_id: null, keep: true, ladder_step: 2, due_at: "2026-12-06T00:00:00Z", last_walk_at: null }, error: null }],
      routes: [{ data: routeRow, error: null }],
      route_places: [{ data: places, error: null }],
      palace_spots: [{ data: [spot("s1", "p2", "Milk"), spot("s2", null, "Eggs")], error: null }],
    });
    const p = await loadPalace(client, "u1", "pal1");
    expect(p?.placed.map((x) => [x.place.name, x.spot?.item ?? null])).toEqual([
      ["Washing machine", null],
      ["Fridge", "Milk"],
    ]);
    expect(p?.unplaced.map((s) => s.item)).toEqual(["Eggs"]);
    expect([p?.keep, p?.ladderStep, p?.source]).toEqual([true, 2, "own"]);
  });

  it("the list: own palaces with route name and item count; before the database file, not set up", async () => {
    const { client, calls } = fakeClient({
      palaces: [{ data: [{ id: "pal1", route_id: "r1", title: "T", source: "own", book_id: null, keep: false, ladder_step: 0, due_at: null, last_walk_at: null }], error: null }],
      routes: [{ data: [{ id: "r1", name: "Kitchen" }], error: null }],
      palace_spots: [{ data: [{ palace_id: "pal1" }, { palace_id: "pal1" }], error: null }],
    });
    expect((await listPalaces(client, "u1")).palaces).toMatchObject([{ id: "pal1", routeName: "Kitchen", spotCount: 2 }]);
    expect(args(calls, "palaces", "eq")).toEqual([["user_id", "u1"]]);
    const missing = fakeClient({ palaces: [{ data: null, error: { code: "42P01" } }] });
    expect(await listPalaces(missing.client, "u1")).toEqual({ available: false, palaces: [] });
  });
});

describe("changing a palace's items", () => {
  /** Like fakeClient, with `update` as well. */
  function client2(replies: Record<string, { data?: unknown; error: unknown }[]>) {
    const calls: Call[] = [];
    const from = vi.fn((table: string) => {
      const b: Record<string, unknown> = {};
      for (const name of ["select", "eq", "in", "is", "order", "update", "insert", "delete", "maybeSingle"]) {
        b[name] = (...a: unknown[]) => {
          calls.push([table, name, a]);
          return b;
        };
      }
      b.then = (resolve: (v: unknown) => unknown) => Promise.resolve(replies[table]?.shift() ?? { data: [], error: null }).then(resolve);
      return b;
    });
    return { client: { from } as never, calls };
  }

  it("reads an own list: one item per line, blanks out, a colon starts the note", () => {
    expect(readOwnList("Milk\r\n\n  Bread : seeded \n: no item\nhttp://x")).toEqual([
      { item: "Milk" },
      { item: "Bread", detail: "seeded" },
      { item: ": no item" },
      { item: "http", detail: "//x" },
    ]);
  });

  it("a move onto a taken place swaps, never with two items on one place", async () => {
    const { client, calls } = client2({
      palace_spots: [
        {
          data: [
            { id: "s1", place_id: "p1" },
            { id: "s2", place_id: "p2" },
          ],
          error: null,
        },
      ],
    });
    expect(await moveSpot(client, "u", "pal", "s1", "p2")).toBe(true);
    expect(args(calls, "palace_spots", "update")).toEqual([[{ place_id: null }], [{ place_id: "p2" }], [{ place_id: "p1" }]]);
  });

  it("a move onto a free place is one write; someone else's item is not moved", async () => {
    const one = client2({ palace_spots: [{ data: [{ id: "s1", place_id: "p1" }], error: null }] });
    expect(await moveSpot(one.client, "u", "pal", "s1", "p3")).toBe(true);
    expect(args(one.calls, "palace_spots", "update")).toEqual([[{ place_id: "p3" }]]);
    const none = client2({ palace_spots: [{ data: [], error: null }] });
    expect(await moveSpot(none.client, "u", "pal", "s9", "p3")).toBe(false);
    expect(args(none.calls, "palace_spots", "update")).toEqual([]);
  });

  it("a picture written by the person is theirs; an empty one has no maker", async () => {
    const a = client2({ palace_spots: [{ data: [{ id: "s1" }], error: null }] });
    expect(await saveSpot(a.client, "u", "pal", "s1", { item: " Milk ", detail: "", image: "A cow" })).toBe(true);
    expect(args(a.calls, "palace_spots", "update")[0]).toEqual([{ item: "Milk", detail: "", image: "A cow", image_by: "me" }]);
    const b = client2({ palace_spots: [{ data: [], error: null }] });
    expect(await saveSpot(b.client, "u", "pal", "s1", { item: "Milk", detail: "", image: "  " })).toBe(false);
    expect(args(b.calls, "palace_spots", "update")[0]).toEqual([{ item: "Milk", detail: "", image: "", image_by: null }]);
  });
});

describe("logging a learning walk", () => {
  const palaceRow = { id: "pal1", route_id: "r1", title: "T", source: "own", book_id: null, keep: false, ladder_step: 0, due_at: null, last_walk_at: null };
  const spot = (id: string, place: string | null) => ({ id, place_id: place, lesson_id: null, item: id, detail: "", image: "", image_by: null });
  const reads = (spots: unknown[]): Record<string, { data?: unknown; error: unknown }[]> => ({
    palaces: [{ data: palaceRow, error: null }],
    routes: [{ data: routeRow, error: null }],
    route_places: [{ data: places, error: null }],
    palace_spots: [{ data: spots, error: null }],
  });

  it("counts the placed items itself, logs the direction, and marks when it was walked", async () => {
    const { client, calls } = fakeClient(reads([spot("s1", "p1"), spot("s2", "p2"), spot("s3", null)]));
    expect(await recordLearnWalk(client, "u1", "pal1", "backward")).toBe(true);
    const [walk] = args(calls, "palace_walks", "insert")[0] as [{ walked_at: string }];
    expect(walk).toMatchObject({ user_id: "u1", palace_id: "pal1", mode: "learn", direction: "backward", total: 2 });
    // never learned before: now on the first rung, due 10 minutes after the walk
    const due = new Date(new Date(walk.walked_at).getTime() + 10 * 60_000).toISOString();
    expect(args(calls, "palaces", "update")).toEqual([[{ last_walk_at: walk.walked_at, ladder_step: 1, due_at: due }]]);
  });

  it("a learning walk on a palace already on the ladder only marks when it was walked", async () => {
    const r = reads([spot("s1", "p1")]);
    r.palaces = [{ data: { ...palaceRow, ladder_step: 4, due_at: "2026-12-09T00:00:00Z" }, error: null }];
    const { client, calls } = fakeClient(r);
    await recordLearnWalk(client, "u1", "pal1", "forward");
    expect(Object.keys((args(calls, "palaces", "update")[0] as [object])[0])).toEqual(["last_walk_at"]);
  });

  it("someone else's palace, or nothing placed: nothing logged", async () => {
    const none = fakeClient({ palaces: [{ data: null, error: null }] });
    expect(await recordLearnWalk(none.client, "u1", "pal1", "forward")).toBe(false);
    const empty = fakeClient(reads([spot("s3", null)]));
    expect(await recordLearnWalk(empty.client, "u1", "pal1", "forward")).toBe(false);
    expect(args(empty.calls, "palace_walks", "insert")).toEqual([]);
  });

  it("a failed write throws, so the screen never claims it was saved", async () => {
    const r = reads([spot("s1", "p1")]) as Record<string, { data?: unknown; error: unknown }[]>;
    r.palace_walks = [{ error: { code: "x" } }];
    await expect(recordLearnWalk(fakeClient(r).client, "u1", "pal1", "forward")).rejects.toEqual({ code: "x" });
  });
});

describe("logging a recall walk", () => {
  const palaceRow = { id: "pal1", route_id: "r1", title: "T", source: "own", book_id: null, keep: false, ladder_step: 0, due_at: null, last_walk_at: null };
  const spot = (id: string, place: string | null) => ({ id, place_id: place, lesson_id: null, item: id, detail: "", image: "", image_by: null });
  const reads = (spots: unknown[]): Record<string, { data?: unknown; error: unknown }[]> => ({
    palaces: [{ data: palaceRow, error: null }],
    routes: [{ data: routeRow, error: null }],
    route_places: [{ data: places, error: null }],
    palace_spots: [{ data: spots, error: null }],
  });

  it("the score counts placed items; marks for items not placed here are dropped", async () => {
    const { client, calls } = fakeClient(reads([spot("s1", "p1"), spot("s2", "p2"), spot("s3", null)]));
    expect(await recordRecallWalk(client, "u1", "pal1", "backward", ["s2", "s3", "elsewhere", "s2"])).toMatchObject({ total: 2, recalled: 1, missed: ["s2"] });
    const [walk] = args(calls, "palace_walks", "insert")[0] as [Record<string, unknown>];
    expect(walk).toMatchObject({ mode: "recall", direction: "backward", total: 2, recalled: 1, missed: ["s2"] });
    expect(args(calls, "palaces", "update")).toHaveLength(1);
  });

  it("moves the palace on the ladder: clean up one rung, half missed stays, more than half back to 1 day", async () => {
    const onRung = (step: number, spots: unknown[]) => {
      const r = reads(spots);
      r.palaces = [{ data: { ...palaceRow, ladder_step: step }, error: null }];
      return fakeClient(r);
    };
    const two = [spot("s1", "p1"), spot("s2", "p2")];
    const rungAfter = async (step: number, missed: string[]) => {
      const { client, calls } = onRung(step, two);
      const out = await recordRecallWalk(client, "u1", "pal1", "forward", missed);
      const [change] = args(calls, "palaces", "update")[0] as [{ ladder_step: number; due_at: string }];
      expect(out?.dueAt).toBe(change.due_at);
      return change.ladder_step;
    };
    expect(await rungAfter(5, [])).toBe(6);
    expect(await rungAfter(5, ["s1"])).toBe(5);
    expect(await rungAfter(9, ["s1", "s2"])).toBe(3);
  });

  it("someone else's palace, or nothing placed: nothing logged", async () => {
    expect(await recordRecallWalk(fakeClient({ palaces: [{ data: null, error: null }] }).client, "u1", "pal1", "forward", [])).toBeNull();
    const empty = fakeClient(reads([spot("s3", null)]));
    expect(await recordRecallWalk(empty.client, "u1", "pal1", "forward", [])).toBeNull();
    expect(args(empty.calls, "palace_walks", "insert")).toEqual([]);
  });
});

describe("for the Review page", () => {
  const row = (id: string, due: string | null, step = 2) => ({ id, route_id: "r1", title: id, source: "own", book_id: null, keep: false, ladder_step: step, due_at: due, last_walk_at: null });
  const now = new Date("2026-12-05T12:00:00Z");

  it("due palaces: only those due now and holding items, longest overdue first", async () => {
    const { client } = fakeClient({
      palaces: [{ data: [row("later", "2026-12-06T00:00:00Z"), row("due2", "2026-12-05T11:00:00Z"), row("due1", "2026-12-01T00:00:00Z"), row("never", null, 0), row("empty", "2026-12-01T00:00:00Z")], error: null }],
      routes: [{ data: [{ id: "r1", name: "Kitchen" }], error: null }],
      palace_spots: [{ data: ["later", "due2", "due1", "never"].map((p) => ({ palace_id: p })), error: null }],
    });
    const out = await listDuePalaces(client, "u1", now);
    expect(out.palaces.map((p) => p.id)).toEqual(["due1", "due2"]);
    expect(out.palaces[0]).toMatchObject({ spotCount: 1, ladderStep: 2 });
  });

  it("due palaces before the database file: not set up", async () => {
    const { client } = fakeClient({ palaces: [{ data: null, error: { code: "42P01" } }] });
    expect(await listDuePalaces(client, "u1", now)).toEqual({ available: false, palaces: [] });
  });

  it("missed places: from each palace's latest recall only; removed or unplaced items left out", async () => {
    const { client, calls } = fakeClient({
      palace_walks: [
        {
          data: [
            { palace_id: "A", missed: ["s1", "s2", "gone"], walked_at: "2026-12-05T10:00:00Z" },
            { palace_id: "A", missed: ["old"], walked_at: "2026-12-04T10:00:00Z" },
            { palace_id: "B", missed: [], walked_at: "2026-12-03T10:00:00Z" },
            { palace_id: "B", missed: ["sB"], walked_at: "2026-12-02T10:00:00Z" },
          ],
          error: null,
        },
      ],
      palace_spots: [{ data: [{ id: "s1", palace_id: "A", place_id: "p1", item: "Milk" }, { id: "s2", palace_id: "A", place_id: null, item: "Eggs" }], error: null }],
      route_places: [{ data: [{ id: "p1", name: "Fridge" }], error: null }],
      palaces: [{ data: [{ id: "A", title: "Shopping" }, { id: "B", title: "Other" }], error: null }],
    });
    expect((await listMissedPlaces(client, "u1")).places).toEqual([{ palaceId: "A", palaceTitle: "Shopping", spotId: "s1", place: "Fridge", item: "Milk", walkedAt: "2026-12-05T10:00:00Z" }]);
    expect(args(calls, "palace_spots", "in")[0]).toEqual(["id", ["s1", "s2", "gone"]]);
  });

  it("missed places: none missed reads nothing more; before the database file, not set up", async () => {
    const none = fakeClient({ palace_walks: [{ data: [{ palace_id: "A", missed: [], walked_at: "x" }], error: null }] });
    expect(await listMissedPlaces(none.client, "u1")).toEqual({ available: true, places: [] });
    expect(args(none.calls, "palace_spots", "select")).toEqual([]);
    const missing = fakeClient({ palace_walks: [{ data: null, error: { code: "PGRST205" } }] });
    expect(await listMissedPlaces(missing.client, "u1")).toEqual({ available: false, places: [] });
  });
});

describe("the ULM House", () => {
  const houseRow = { id: "h1", name: "ULM House", kind: "house", scene_version: 1, learned_at: null };

  it("the first time: one route of kind house, the house's version, its 20 places in walking order", async () => {
    const { client, calls } = fakeClient({ routes: [{ data: [], error: null }, { data: { id: "h1" }, error: null }], route_places: [{ error: null }] });
    expect(await ensureHouseRoute(client, "u1")).toBe("h1");
    expect(args(calls, "routes", "eq")).toEqual([
      ["user_id", "u1"],
      ["kind", "house"],
      ["scene_version", CURRENT_HOUSE.version],
    ]);
    expect(args(calls, "routes", "insert")).toEqual([[{ user_id: "u1", name: "ULM House", kind: "house", scene_version: CURRENT_HOUSE.version }]]);
    const rows = args(calls, "route_places", "insert")[0]![0] as { position: number; name: string }[];
    expect(rows.map((r) => r.name)).toEqual(placeNames(CURRENT_HOUSE));
    expect(rows.map((r) => r.position)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("after that: the existing one, nothing made", async () => {
    const { client, calls } = fakeClient({ routes: [{ data: [{ id: "h0" }], error: null }] });
    expect(await ensureHouseRoute(client, "u1")).toBe("h0");
    expect(args(calls, "routes", "insert")).toEqual([]);
  });

  it("made at the same moment by another request (unique index): that one is used", async () => {
    const { client } = fakeClient({
      routes: [{ data: [], error: null }, { data: null, error: { code: "23505" } }, { data: [{ id: "h2" }], error: null }],
    });
    expect(await ensureHouseRoute(client, "u1")).toBe("h2");
  });

  it("before the database file: the error goes up for the page to say not set up", async () => {
    const { client } = fakeClient({ routes: [{ data: null, error: { code: "PGRST205" } }] });
    await expect(ensureHouseRoute(client, "u1")).rejects.toEqual({ code: "PGRST205" });
  });

  it("learned: sets learned_at on the person's own house route only", async () => {
    const { client, calls } = fakeClient({ routes: [{ data: houseRow, error: null }, { data: [{ id: "h1" }], error: null }] });
    expect(await markHouseLearned(client, "u1", "h1")).toBe(true);
    const update = args(calls, "routes", "update");
    expect(update).toHaveLength(1);
    expect(typeof (update[0]![0] as { learned_at: string }).learned_at).toBe("string");
    expect(args(calls, "routes", "eq")).toContainEqual(["kind", "house"]);
  });

  it("learned again: the first date is kept; not a house route, or not theirs: false", async () => {
    const again = fakeClient({ routes: [{ data: { ...houseRow, learned_at: "2026-12-01T00:00:00Z" }, error: null }] });
    expect(await markHouseLearned(again.client, "u1", "h1")).toBe(true);
    expect(args(again.calls, "routes", "update")).toEqual([]);
    const own = fakeClient({ routes: [{ data: routeRow, error: null }] });
    expect(await markHouseLearned(own.client, "u1", "r1")).toBe(false);
    const none = fakeClient({ routes: [{ data: null, error: null }] });
    expect(await markHouseLearned(none.client, "u1", "r9")).toBe(false);
    expect([...args(own.calls, "routes", "update"), ...args(none.calls, "routes", "update")]).toEqual([]);
  });

  it("a house route can't be renamed or have its places changed: nothing is written", async () => {
    const rename = fakeClient({ routes: [{ data: { kind: "house" }, error: null }] });
    await expect(renameRoute(rename.client, "u1", "h1", "My house")).rejects.toThrow(HOUSE_LOCKED);
    expect(args(rename.calls, "routes", "update")).toEqual([]);
    const places = fakeClient({ routes: [{ data: { kind: "house" }, error: null }] });
    await expect(saveRoutePlaces(places.client, "u1", "h1", [{ name: "Sofa" }])).rejects.toThrow(HOUSE_LOCKED);
    expect(places.calls.filter(([t]) => t === "route_places")).toEqual([]);
  });

  it("an own route is still renamed as before", async () => {
    const { client, calls } = fakeClient({ routes: [{ data: { kind: "own" }, error: null }, { data: [{ id: "r1" }], error: null }] });
    expect(await renameRoute(client, "u1", "r1", "Kitchen")).toBe(true);
    expect(args(calls, "routes", "update")).toEqual([[{ name: "Kitchen" }]]);
  });

  it("no palace on a house route that isn't learned; a learned one takes palaces like any route", async () => {
    const locked = fakeClient({ routes: [{ data: houseRow, error: null }], route_places: [{ data: places, error: null }] });
    await expect(createPalace(locked.client, "u1", { routeId: "h1", title: "T", source: "own", items: [{ item: "Milk" }] })).rejects.toThrow(HOUSE_NOT_LEARNED);
    expect(args(locked.calls, "palaces", "insert")).toEqual([]);
    const learned = fakeClient({
      routes: [{ data: { ...houseRow, learned_at: "2026-12-01T00:00:00Z" }, error: null }],
      route_places: [{ data: places, error: null }],
      palaces: [{ data: { id: "pal1" }, error: null }],
      palace_spots: [{ error: null }],
    });
    expect(await createPalace(learned.client, "u1", { routeId: "h1", title: "T", source: "own", items: [{ item: "Milk" }] })).toBe("pal1");
  });

  it("the route list carries when a house route was learned", async () => {
    const { client } = fakeClient({
      routes: [{ data: [{ id: "h1", name: "ULM House", kind: "house", learned_at: "2026-12-01T00:00:00Z" }], error: null }],
      route_places: [{ data: [{ route_id: "h1" }], error: null }],
    });
    expect((await listRoutes(client, "u1")).routes).toEqual([{ id: "h1", name: "ULM House", kind: "house", placeCount: 1, learnedAt: "2026-12-01T00:00:00Z" }]);
  });
});
