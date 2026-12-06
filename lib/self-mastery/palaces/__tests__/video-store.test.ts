// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { VIDEO_ROUTE, VideoRouteError, createVideoRoute, deleteRoute, loadRoute, saveRoutePlaces, saveVideoStops, signWalkFiles } from "../store";

const U = "aaaaaaaa-0000-0000-0000-00000000000a";
const K = "12345678-1234-1234-1234-123456789abc";
const VIDEO = `${U}/${K}.mp4`;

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
    createSignedUrls: vi.fn(async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}`, error: null })), error: null })),
  };
  const storage = { from: vi.fn(() => bucket) };
  return { client: { from, storage } as never, calls, removed, bucket };
}
const args = (calls: Call[], table: string, name: string) => calls.filter(([t, n]) => t === table && n === name).map(([, , a]) => a);
const videoRow = { id: "r1", name: "My room", kind: "video", scene_version: null, learned_at: null, video_path: VIDEO, video_type: "video/mp4", video_ms: 30_000 };
const uploaded = { [U]: [`${K}.mp4`], [`${U}/${K}`]: ["2000.jpg", "9000.jpg"] };

describe("a new video route", () => {
  it("is saved with its stops in time order, each with its time and frame, once every file is there", async () => {
    const { client, calls } = fakeClient({ routes: [{ data: { id: "r1" }, error: null }], route_places: [{ error: null }] }, uploaded);
    const id = await createVideoRoute(client, U, {
      name: " My room ",
      key: K,
      type: "video/mp4",
      durationMs: 30_000,
      stops: [
        { name: "Fridge", atMs: 9000 },
        { name: "Door", atMs: 2000 },
      ],
    });
    expect(id).toBe("r1");
    expect(args(calls, "routes", "insert")).toEqual([[{ user_id: U, name: "My room", kind: "video", video_path: VIDEO, video_type: "video/mp4", video_ms: 30_000 }]]);
    expect(args(calls, "route_places", "insert")).toEqual([
      [
        [
          { user_id: U, route_id: "r1", position: 1, name: "Door", at_ms: 2000, still_path: `${U}/${K}/2000.jpg` },
          { user_id: U, route_id: "r1", position: 2, name: "Fridge", at_ms: 9000, still_path: `${U}/${K}/9000.jpg` },
        ],
      ],
    ]);
  });

  it("is refused, with nothing written, when a file didn't arrive", async () => {
    const { client, calls } = fakeClient({}, { [U]: [`${K}.mp4`], [`${U}/${K}`]: ["2000.jpg"] });
    await expect(
      createVideoRoute(client, U, { name: "Room", key: K, type: "video/mp4", durationMs: 30_000, stops: [{ name: "A", atMs: 2000 }, { name: "B", atMs: 9000 }] }),
    ).rejects.toBeInstanceOf(VideoRouteError);
    expect(args(calls, "routes", "insert")).toEqual([]);
  });

  it("is refused when stops break the rules or the key is not one", async () => {
    const { client } = fakeClient({}, uploaded);
    await expect(createVideoRoute(client, U, { name: "Room", key: K, type: "video/mp4", durationMs: 30_000, stops: [{ name: "A", atMs: 2000 }, { name: "B", atMs: 2500 }] })).rejects.toThrow("too_close");
    await expect(createVideoRoute(client, U, { name: "Room", key: K, type: "video/mp4", durationMs: 30_000, stops: [] })).rejects.toThrow("none");
    await expect(createVideoRoute(client, U, { name: "Room", key: "../x", type: "video/mp4", durationMs: 30_000, stops: [{ name: "A", atMs: 1 }] })).rejects.toBeInstanceOf(VideoRouteError);
    await expect(createVideoRoute(client, U, { name: " ", key: K, type: "video/mp4", durationMs: 30_000, stops: [{ name: "A", atMs: 1 }] })).rejects.toThrow(/name/);
  });

  it("is removed again when its stops are refused", async () => {
    const { client, calls } = fakeClient({ routes: [{ data: { id: "r1" }, error: null }, { error: null }], route_places: [{ error: { code: "23514" } }] }, uploaded);
    await expect(createVideoRoute(client, U, { name: "Room", key: K, type: "video/mp4", durationMs: 30_000, stops: [{ name: "A", atMs: 2000 }] })).rejects.toEqual({ code: "23514" });
    expect(args(calls, "routes", "delete")).toHaveLength(1);
  });
});

describe("a video route", () => {
  it("loads with its video and each place's time and frame", async () => {
    const { client } = fakeClient({
      routes: [{ data: videoRow, error: null }],
      route_places: [{ data: [{ id: "p1", position: 1, name: "Door", note: "", at_ms: 2000, still_path: `${U}/${K}/2000.jpg` }], error: null }],
    });
    const route = await loadRoute(client, U, "r1");
    expect(route?.video).toEqual({ path: VIDEO, type: "video/mp4", ms: 30_000 });
    expect(route?.places[0]).toMatchObject({ atMs: 2000, stillPath: `${U}/${K}/2000.jpg` });
  });

  it("can't have its places changed by the text-route editor", async () => {
    const { client } = fakeClient({ routes: [{ data: { kind: "video" }, error: null }] });
    await expect(saveRoutePlaces(client, U, "r1", [{ name: "Door" }])).rejects.toThrow(VIDEO_ROUTE);
  });

  it("saves edited stops: kept ones moved, new ones added, the rest removed, old frames cleaned up", async () => {
    const { client, calls, removed } = fakeClient(
      {
        routes: [{ data: videoRow, error: null }],
        route_places: [
          {
            data: [
              { id: "p1", position: 1, name: "Door", note: "", at_ms: 2000, still_path: `${U}/${K}/2000.jpg` },
              { id: "p2", position: 2, name: "Couch", note: "", at_ms: 6000, still_path: `${U}/${K}/6000.jpg` },
            ],
            error: null,
          },
          { error: null },
          { error: null },
          { error: null },
        ],
      },
      { [U]: [`${K}.mp4`], [`${U}/${K}`]: ["2000.jpg", "2500.jpg", "6000.jpg", "9000.jpg"] },
    );
    await saveVideoStops(client, U, "r1", [
      { id: "p1", name: "Front door", atMs: 2500 },
      { name: "Fridge", atMs: 9000 },
    ]);
    expect(args(calls, "route_places", "delete")).toHaveLength(1);
    expect(args(calls, "route_places", "in")).toEqual([["id", ["p2"]]]);
    expect(args(calls, "route_places", "upsert")[0]![0]).toEqual([{ id: "p1", user_id: U, route_id: "r1", position: 1, name: "Front door", at_ms: 2500, still_path: `${U}/${K}/2500.jpg` }]);
    expect(args(calls, "route_places", "insert")[0]![0]).toEqual([{ user_id: U, route_id: "r1", position: 2, name: "Fridge", at_ms: 9000, still_path: `${U}/${K}/9000.jpg` }]);
    expect(removed).toEqual([[`${U}/${K}/2000.jpg`, `${U}/${K}/6000.jpg`]]);
  });

  it("refuses stops for a route that has no video", async () => {
    const { client } = fakeClient({ routes: [{ data: { ...videoRow, kind: "own", video_path: null, video_type: null, video_ms: null }, error: null }], route_places: [{ data: [], error: null }] });
    await expect(saveVideoStops(client, U, "r1", [{ name: "A", atMs: 1000 }])).rejects.toThrow(/no video/);
  });

  it("goes with its video and frames when removed", async () => {
    const { client, removed } = fakeClient(
      { routes: [{ data: videoRow, error: null }, { error: null }], route_places: [{ data: [], error: null }] },
      { [`${U}/${K}`]: ["2000.jpg"] },
    );
    await deleteRoute(client, U, "r1");
    expect(removed).toEqual([[VIDEO, `${U}/${K}/2000.jpg`]]);
  });

  it("keeps its files when the database refuses the removal", async () => {
    const { client, removed } = fakeClient({ routes: [{ data: videoRow, error: null }, { error: { code: "23503" } }], route_places: [{ data: [], error: null }] });
    await expect(deleteRoute(client, U, "r1")).rejects.toEqual({ code: "23503" });
    expect(removed).toEqual([]);
  });
});

it("signs only the person's own walk files", async () => {
  const { client, bucket } = fakeClient({});
  const out = await signWalkFiles(client, U, [VIDEO, null, "someone-else/x.mp4", VIDEO]);
  expect(bucket.createSignedUrls).toHaveBeenCalledWith([VIDEO], 3600);
  expect(out).toEqual({ [VIDEO]: `https://signed/${VIDEO}` });
});
