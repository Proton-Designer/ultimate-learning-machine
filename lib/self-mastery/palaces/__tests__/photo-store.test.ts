// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { PhotoStopError, addPhotoStops, deleteRoute, saveRoutePlaces, saveVideoStops } from "../store";

const U = "aaaaaaaa-0000-0000-0000-00000000000a";
const K = "12345678-1234-1234-1234-123456789abc";
const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const VIDEO = `${U}/${K}.mp4`;
const photo = (k: string) => `${U}/photos/${k}.jpg`;

type Call = [string, string, unknown[]];
/** Tables answer from their own lists of replies; the walks bucket lists the files given per folder and records removals. */
function fakeClient(replies: Record<string, { data?: unknown; error: unknown }[]>, files: Record<string, string[]> = {}) {
  const calls: Call[] = [];
  const removed: string[][] = [];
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
  const bucket = {
    list: vi.fn(async (folder: string, opts?: { search?: string }) => ({
      data: (files[folder] ?? []).filter((n) => !opts?.search || n.includes(opts.search)).map((name) => ({ name, id: "f" })),
      error: null,
    })),
    remove: vi.fn(async (paths: string[]) => {
      removed.push(paths);
      return { data: [], error: null };
    }),
  };
  return { client: { from, storage: { from: vi.fn(() => bucket) } } as never, calls, removed };
}
const args = (calls: Call[], table: string, name: string) => calls.filter(([t, n]) => t === table && n === name).map(([, , a]) => a);
const ownRoute = { id: "r1", name: "Flat", kind: "own", scene_version: null, learned_at: null, video_path: null, video_type: null, video_ms: null };
const place = (id: string, position: number, name: string, extra: { at_ms?: number | null; still_path?: string | null } = {}) => ({ id, position, name, note: "", at_ms: null, still_path: null, ...extra });
const uploaded = { [`${U}/photos`]: [`${P1}.jpg`, `${P2}.jpg`] };

describe("adding photo stops", () => {
  it("inserts them after the given place, named Stop N, moving the later places down in one write", async () => {
    const { client, calls } = fakeClient(
      { routes: [{ data: ownRoute, error: null }], route_places: [{ data: [place("a", 1, "Door"), place("b", 2, "Fridge"), place("c", 3, "Sofa")], error: null }, { error: null }] },
      uploaded,
    );
    const added = await addPhotoStops(client, U, "r1", "a", [P1, P2]);
    expect(added.map((p) => [p.name, p.position, p.stillPath])).toEqual([
      ["Stop 4", 2, photo(P1)],
      ["Stop 5", 3, photo(P2)],
    ]);
    const [[rows, opts]] = args(calls, "route_places", "upsert") as [[Record<string, unknown>[], unknown]];
    expect(opts).toEqual({ onConflict: "id" });
    expect(rows.map((r) => [r.name, r.position, r.at_ms, r.still_path])).toEqual([
      ["Fridge", 4, null, null],
      ["Sofa", 5, null, null],
      ["Stop 4", 2, null, photo(P1)],
      ["Stop 5", 3, null, photo(P2)],
    ]);
    expect(rows.every((r) => r.user_id === U && r.route_id === "r1")).toBe(true);
  });

  it("goes at the start for null and at the end for a place not on the route", async () => {
    const make = () => fakeClient({ routes: [{ data: ownRoute, error: null }], route_places: [{ data: [place("a", 1, "Door")], error: null }, { error: null }] }, uploaded);
    expect((await addPhotoStops(make().client, U, "r1", null, [P1]))[0]!.position).toBe(1);
    expect((await addPhotoStops(make().client, U, "r1", "gone", [P1]))[0]!.position).toBe(2);
  });

  it("asks only for the person's own route, and refuses one that isn't theirs", async () => {
    const { client, calls } = fakeClient({ routes: [{ data: null, error: null }] }, uploaded);
    await expect(addPhotoStops(client, U, "r1", null, [P1])).rejects.toMatchObject({ reason: "not_found" });
    expect(args(calls, "routes", "eq")).toContainEqual(["user_id", U]);
    expect(args(calls, "route_places", "upsert")).toEqual([]);
  });

  it("refuses a house route", async () => {
    const { client } = fakeClient({ routes: [{ data: { ...ownRoute, kind: "house", scene_version: 1 }, error: null }], route_places: [{ data: [], error: null }] }, uploaded);
    await expect(addPhotoStops(client, U, "r1", null, [P1])).rejects.toMatchObject({ reason: "locked" });
  });

  it("keeps the limits: 60 places on a video route, 200 on others", async () => {
    const sixty = Array.from({ length: 59 }, (_, i) => place(`v${i}`, i + 1, `S${i}`, { at_ms: i * 2000, still_path: `${U}/${K}/${i * 2000}.jpg` }));
    const video = { ...ownRoute, kind: "video", video_path: VIDEO, video_type: "video/mp4", video_ms: 200_000 };
    const v = fakeClient({ routes: [{ data: video, error: null }], route_places: [{ data: sixty, error: null }] }, uploaded);
    await expect(addPhotoStops(v.client, U, "r1", null, [P1, P2])).rejects.toMatchObject({ reason: "too_many", message: "This route has room for 1 more place." });
    const full = Array.from({ length: 200 }, (_, i) => place(`p${i}`, i + 1, `P${i}`));
    const o = fakeClient({ routes: [{ data: ownRoute, error: null }], route_places: [{ data: full, error: null }] }, uploaded);
    await expect(addPhotoStops(o.client, U, "r1", null, [P1])).rejects.toMatchObject({ reason: "too_many" });
  });

  it("refuses keys that aren't keys, too many at once, or a photo that didn't arrive", async () => {
    const { client } = fakeClient({}, uploaded);
    await expect(addPhotoStops(client, U, "r1", null, ["../x"])).rejects.toBeInstanceOf(PhotoStopError);
    await expect(addPhotoStops(client, U, "r1", null, [])).rejects.toBeInstanceOf(PhotoStopError);
    await expect(addPhotoStops(client, U, "r1", null, [P1, P1])).rejects.toBeInstanceOf(PhotoStopError);
    const missing = fakeClient({ routes: [{ data: ownRoute, error: null }], route_places: [{ data: [], error: null }] }, { [`${U}/photos`]: [`${P1}.jpg`] });
    await expect(addPhotoStops(missing.client, U, "r1", null, [P1, P2])).rejects.toMatchObject({ reason: "files" });
    expect(args(missing.calls, "route_places", "upsert")).toEqual([]);
  });
});

describe("removing photo stops", () => {
  it("the text-route editor removes a dropped photo stop's file, and only photo files", async () => {
    const { client, removed } = fakeClient(
      {
        routes: [{ data: { kind: "own" }, error: null }],
        route_places: [{ data: [{ id: "a", still_path: null }, { id: "b", still_path: photo(P1) }, { id: "c", still_path: `${U}/${K}/2000.jpg` }], error: null }],
      },
      uploaded,
    );
    await saveRoutePlaces(client, U, "r1", [{ id: "a", name: "Door" }]);
    expect(removed).toEqual([[photo(P1)]]);
  });

  it("a removed route takes its photos with it", async () => {
    const { client, removed } = fakeClient({ routes: [{ data: ownRoute, error: null }], route_places: [{ data: [place("a", 1, "Door"), place("b", 2, "Stop 2", { still_path: photo(P1) })], error: null }] });
    await deleteRoute(client, U, "r1");
    expect(removed).toEqual([[photo(P1)]]);
  });
});

describe("a video route with photo stops", () => {
  const video = { ...ownRoute, kind: "video", video_path: VIDEO, video_type: "video/mp4", video_ms: 30_000 };
  const places = [place("a", 1, "Door", { at_ms: 2000, still_path: `${U}/${K}/2000.jpg` }), place("p", 2, "Stop 2", { still_path: photo(P1) }), place("b", 3, "Desk", { at_ms: 9000, still_path: `${U}/${K}/9000.jpg` })];
  const files = { [U]: [`${K}.mp4`], [`${U}/${K}`]: ["2000.jpg", "9000.jpg"] };

  it("saves photo stops where they are, keeping their photo, and video stops in time order", async () => {
    const { client, calls } = fakeClient({ routes: [{ data: video, error: null }], route_places: [{ data: places, error: null }] }, files);
    await saveVideoStops(client, U, "r1", [
      { id: "b", name: "Desk", atMs: 9000 },
      { id: "p", name: "Window", atMs: null },
      { id: "a", name: "Door", atMs: 2000 },
    ]);
    const [[rows]] = args(calls, "route_places", "upsert") as [[Record<string, unknown>[]]];
    expect(rows.map((r) => [r.id, r.position, r.name, r.at_ms, r.still_path])).toEqual([
      ["a", 1, "Door", 2000, `${U}/${K}/2000.jpg`],
      ["p", 2, "Window", null, photo(P1)],
      ["b", 3, "Desk", 9000, `${U}/${K}/9000.jpg`],
    ]);
  });

  it("removes a dropped photo stop's file", async () => {
    const { client, removed } = fakeClient({ routes: [{ data: video, error: null }], route_places: [{ data: places, error: null }] }, files);
    await saveVideoStops(client, U, "r1", [
      { id: "a", name: "Door", atMs: 2000 },
      { id: "b", name: "Desk", atMs: 9000 },
    ]);
    expect(removed).toContainEqual([photo(P1)]);
  });

  it("refuses a photo stop that isn't on the route", async () => {
    const { client } = fakeClient({ routes: [{ data: video, error: null }], route_places: [{ data: places, error: null }] }, files);
    await expect(saveVideoStops(client, U, "r1", [{ id: "zzz", name: "X", atMs: null }])).rejects.toMatchObject({ reason: "stops" });
  });
});
