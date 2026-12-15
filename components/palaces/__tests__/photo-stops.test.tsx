import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const saveRoute = vi.fn();
const removeRoute = vi.fn();
const addPhotoStopsAction = vi.fn();
const saveVideoStopsAction = vi.fn();
const logLearnWalk = vi.fn();
const logRecallWalk = vi.fn();
const push = vi.fn();
const refresh = vi.fn();
vi.mock("@/app/(app)/library/palaces/palace-actions", () => ({
  saveRoute: (...a: unknown[]) => saveRoute(...a),
  removeRoute: (...a: unknown[]) => removeRoute(...a),
  addPhotoStopsAction: (...a: unknown[]) => addPhotoStopsAction(...a),
  saveVideoStopsAction: (...a: unknown[]) => saveVideoStopsAction(...a),
  logLearnWalk: (...a: unknown[]) => logLearnWalk(...a),
  logRecallWalk: (...a: unknown[]) => logRecallWalk(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));
const uploadWalkFile = vi.fn();
vi.mock("@/lib/self-mastery/palaces/walk-files", () => ({
  UploadError: class extends Error {},
  uploadWalkFile: (...a: unknown[]) => uploadWalkFile(...a),
  captureFrame: vi.fn(),
  seekTo: vi.fn(async () => {}),
}));
const downscalePhoto = vi.fn();
vi.mock("@/lib/self-mastery/palaces/photo-files", async (orig) => ({
  ...(await orig<typeof import("@/lib/self-mastery/palaces/photo-files")>()),
  downscalePhoto: (...a: unknown[]) => downscalePhoto(...a),
}));

import { RouteEditor } from "../route-editor";
import { VideoRoute } from "../video-route";
import { WalkPlayer } from "../walk-player";
import { RecallPlayer } from "../recall-player";

const U = "u1";
const K1 = "cccccccc-1111-4111-8111-cccccccccccc";
const K2 = "dddddddd-1111-4111-8111-dddddddddddd";
const jpg = (name: string) => new File(["x"], name, { type: "image/jpeg" });
const names = () => screen.getAllByRole("textbox", { name: /^Place \d+$/ }).map((el) => (el as HTMLInputElement).value);

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  let n = 0;
  vi.spyOn(crypto, "randomUUID").mockImplementation(() => ([K1, K2][n++ % 2] as `${string}-${string}-${string}-${string}-${string}`));
  URL.createObjectURL = vi.fn(() => "blob:photo");
  URL.revokeObjectURL = vi.fn();
  downscalePhoto.mockResolvedValue(new Blob(["small"], { type: "image/jpeg" }));
  uploadWalkFile.mockResolvedValue(undefined);
  saveRoute.mockResolvedValue({ ok: true, routeId: "r1" });
  saveVideoStopsAction.mockResolvedValue({ ok: true, routeId: "r1" });
  addPhotoStopsAction.mockResolvedValue({ ok: true, places: [{ id: "n1", name: "Stop 3" }] });
});

const route = { id: "r1", name: "Flat", places: [{ id: "a", name: "Door" }, { id: "b", name: "Fridge", photo: "https://signed/b.jpg" }] };

describe("adding a stop from a photo on a typed route", () => {
  it("shows photo stops with their thumbnail, a pill between stops and the photo bar", () => {
    const { container } = render(<RouteEditor route={route} userId={U} />);
    expect(container.querySelector('img[src="https://signed/b.jpg"]')).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a stop between place 1 and place 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a stop after the last place" })).toBeTruthy();
    expect(screen.getByTestId("photo-bar")).toBeTruthy();
  });

  it("a new route (nothing saved yet) has no photo controls", () => {
    render(<RouteEditor />);
    expect(screen.queryByTestId("photo-bar")).toBeNull();
  });

  it("between two stops: scales, uploads to the person's photos folder, saves after the place before, and shows it highlighted there", async () => {
    render(<RouteEditor route={route} userId={U} />);
    fireEvent.click(screen.getByRole("button", { name: "Add a stop between place 1 and place 2" }));
    expect(within(screen.getByRole("group", { name: "Add a stop between place 1 and place 2" })).getByRole("button", { name: "Take a photo" })).toBeTruthy();
    const input = screen.getAllByTestId("photo-library-input")[0]!;
    await act(async () => {
      fireEvent.change(input, { target: { files: [jpg("a.jpg")] } });
    });
    await waitFor(() => expect(addPhotoStopsAction).toHaveBeenCalled());
    expect(downscalePhoto).toHaveBeenCalledTimes(1);
    expect(uploadWalkFile).toHaveBeenCalledWith(`${U}/photos/${K1}.jpg`, expect.any(Blob), "image/jpeg");
    expect(addPhotoStopsAction).toHaveBeenCalledWith("r1", "a", [K1]);
    expect(names()).toEqual(["Door", "Stop 3", "Fridge"]);
    expect(screen.getByText("New photo stop · tap to rename")).toBeTruthy();
    // renamed inline, then saved with the route, keeping its id
    fireEvent.change(screen.getByRole("textbox", { name: "Place 2" }), { target: { value: "Hall mirror" } });
    expect(screen.queryByText("New photo stop · tap to rename")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save route" }));
    });
    expect(saveRoute).toHaveBeenCalledWith({
      routeId: "r1",
      name: "Flat",
      places: [
        { id: "a", name: "Door" },
        { id: "n1", name: "Hall mirror" },
        { id: "b", name: "Fridge" },
      ],
    });
  });

  it("from the bar: several photos go at the end", async () => {
    addPhotoStopsAction.mockResolvedValue({ ok: true, places: [{ id: "n1", name: "Stop 3" }, { id: "n2", name: "Stop 4" }] });
    render(<RouteEditor route={route} userId={U} />);
    const bar = screen.getByTestId("photo-bar");
    await act(async () => {
      fireEvent.change(bar.querySelector('[data-testid="photo-library-input"]')!, { target: { files: [jpg("1.jpg"), jpg("2.jpg")] } });
    });
    await waitFor(() => expect(names()).toEqual(["Door", "Fridge", "Stop 3", "Stop 4"]));
    expect(addPhotoStopsAction).toHaveBeenCalledWith("r1", "b", [K1, K2]);
    expect(screen.getByText(/2 photo stops added/)).toBeTruthy();
  });

  it("the camera input asks for the back camera; a refusal is shown and nothing is inserted", async () => {
    addPhotoStopsAction.mockResolvedValue({ ok: false, reason: "too_many", message: "This route has room for 0 more places." });
    render(<RouteEditor route={route} userId={U} />);
    const camera = screen.getByTestId("photo-bar").querySelector('[data-testid="photo-camera-input"]') as HTMLInputElement;
    expect(camera.getAttribute("capture")).toBe("environment");
    expect(camera.getAttribute("accept")).toBe("image/*");
    await act(async () => {
      fireEvent.change(camera, { target: { files: [jpg("c.jpg")] } });
    });
    await waitFor(() => expect(screen.getByText("This route has room for 0 more places.")).toBeTruthy());
    expect(names()).toEqual(["Door", "Fridge"]);
  });

  it("a file that isn't a picture is refused before any upload", async () => {
    render(<RouteEditor route={route} userId={U} />);
    await act(async () => {
      fireEvent.change(screen.getByTestId("photo-bar").querySelector('[data-testid="photo-library-input"]')!, { target: { files: [new File(["x"], "a.pdf", { type: "application/pdf" })] } });
    });
    expect(uploadWalkFile).not.toHaveBeenCalled();
    expect(screen.getByText("That isn't a photo. Pick a picture.")).toBeTruthy();
  });
});

describe("a photo stop on a recorded walk", () => {
  const video = {
    id: "r1",
    name: "My room",
    userId: U,
    key: "12345678-1234-1234-1234-123456789abc",
    src: "https://signed/video.mp4",
    durationMs: 30_000,
    stops: [
      { key: "a", id: "a", name: "Door", atMs: 2000, frame: "https://signed/2000.jpg" },
      { key: "b", id: "b", name: "Desk", atMs: 9000, frame: "https://signed/9000.jpg" },
    ],
  };

  it("is inserted between two stops, kept off the timeline, and saved with no time", async () => {
    render(<VideoRoute route={video} />);
    fireEvent.click(screen.getByRole("button", { name: "Add a stop between stop 1 and stop 2" }));
    const inputs = screen.getAllByTestId("photo-library-input");
    await act(async () => {
      fireEvent.change(inputs[0]!, { target: { files: [jpg("p.jpg")] } });
    });
    await waitFor(() => expect(screen.getByTestId("photo-stop")).toBeTruthy());
    expect(addPhotoStopsAction).toHaveBeenCalledWith("r1", "a", [K1]);
    expect((screen.getByLabelText("Name of stop 2") as HTMLInputElement).value).toBe("Stop 3");
    expect(screen.queryByRole("button", { name: /go to stop 3/i })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save stops" }));
    });
    await waitFor(() => expect(saveVideoStopsAction).toHaveBeenCalled());
    expect(saveVideoStopsAction).toHaveBeenCalledWith("r1", "My room", [
      { id: "a", name: "Door", atMs: 2000 },
      { id: "n1", name: "Stop 3", atMs: null },
      { id: "b", name: "Desk", atMs: 9000 },
    ]);
  });
});

describe("walking and recalling a photo stop", () => {
  const stops = [
    { position: 1, place: "Door", item: "Milk", detail: "", image: "" },
    { position: 2, place: "Hall mirror", item: "Bread", detail: "seeded", image: "", photo: "https://signed/photo.jpg" },
  ];

  it("the walk shows the photo with the item's card over it", async () => {
    render(<WalkPlayer palaceId="pal" title="T" stops={stops} />);
    expect(screen.queryByTestId("photo-view")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    });
    expect(screen.getByTestId("photo-view-image").getAttribute("src")).toBe("https://signed/photo.jpg");
    expect(screen.getByTestId("video-card-title").textContent).toBe("Bread");
  });

  it("on a recorded walk, the video stays (hidden) and the photo shows", async () => {
    render(<WalkPlayer palaceId="pal" title="T" stops={stops} video={{ src: "https://signed/v.mp4", times: [2000, 2000] }} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    });
    expect(screen.getByTestId("photo-view")).toBeTruthy();
    expect(screen.getByTestId("video-view")).toBeTruthy();
  });

  it("recall hides the item on the photo until shown", async () => {
    render(<RecallPlayer palaceId="pal" title="T" direction="forward" stops={[{ spotId: "s2", ...stops[1]! }]} />);
    expect(screen.getByTestId("photo-view-image").getAttribute("src")).toBe("https://signed/photo.jpg");
    expect(screen.getByTestId("video-card-title").textContent).toBe("?");
    fireEvent.click(screen.getByRole("button", { name: /Show what/ }));
    expect(screen.getByTestId("video-card-title").textContent).toBe("Bread");
  });
});
