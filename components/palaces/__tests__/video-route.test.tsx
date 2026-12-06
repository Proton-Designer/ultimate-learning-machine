import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
const saveVideoStopsAction = vi.fn();
const removeRoute = vi.fn();
vi.mock("@/app/(app)/library/palaces/palace-actions", () => ({
  saveVideoStopsAction: (...a: unknown[]) => saveVideoStopsAction(...a),
  removeRoute: (...a: unknown[]) => removeRoute(...a),
}));
const uploadWalkFile = vi.fn();
vi.mock("@/lib/self-mastery/palaces/walk-files", () => ({
  UploadError: class extends Error {},
  uploadWalkFile: (...a: unknown[]) => uploadWalkFile(...a),
  captureFrame: vi.fn(),
  seekTo: vi.fn(async () => {}),
}));

import { VideoRoute, type VideoRouteInfo } from "../video-route";

const route: VideoRouteInfo = {
  id: "r1",
  name: "My room",
  userId: "u1",
  key: "12345678-1234-1234-1234-123456789abc",
  src: "https://signed/video.mp4",
  durationMs: 30_000,
  stops: [
    { key: "p1", id: "p1", name: "Door", atMs: 2000, frame: "https://signed/2000.jpg" },
    { key: "p2", id: "p2", name: "", atMs: 9000, frame: "https://signed/9000.jpg", blob: new Blob(["jpg"]) },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  saveVideoStopsAction.mockResolvedValue({ ok: true, routeId: "r1" });
  removeRoute.mockResolvedValue({ ok: true });
  uploadWalkFile.mockResolvedValue(undefined);
});

describe("a recorded walk's page", () => {
  it("shows each stop with its frame, name and time, and a mark on the timeline", () => {
    render(<VideoRoute route={route} />);
    expect((screen.getByLabelText("Name of stop 1") as HTMLInputElement).value).toBe("Door");
    expect(screen.getByText("0:09")).toBeTruthy();
    expect(screen.getByRole("button", { name: /go to door at 0:02/i })).toBeTruthy();
  });

  it("uploads only new frames, names unnamed stops, and saves name and stops", async () => {
    render(<VideoRoute route={route} />);
    fireEvent.change(screen.getByLabelText("Route name"), { target: { value: "Flat" } });
    fireEvent.click(screen.getByRole("button", { name: "Save stops" }));
    await waitFor(() => expect(saveVideoStopsAction).toHaveBeenCalled());
    expect(uploadWalkFile).toHaveBeenCalledTimes(1);
    expect(uploadWalkFile.mock.calls[0]![0]).toBe(`u1/${route.key}/9000.jpg`);
    expect(saveVideoStopsAction).toHaveBeenCalledWith("r1", "Flat", [
      { id: "p1", name: "Door", atMs: 2000 },
      { id: "p2", name: "Stop 2", atMs: 9000 },
    ]);
    expect(await screen.findByRole("status")).toBeTruthy();
  });

  it("removes a stop from the list before saving", async () => {
    render(<VideoRoute route={route} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove stop 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Save stops" }));
    await waitFor(() => expect(saveVideoStopsAction).toHaveBeenCalledWith("r1", "My room", [{ id: "p2", name: "Stop 1", atMs: 9000 }]));
  });

  it("shows the server's words when saving is refused", async () => {
    saveVideoStopsAction.mockResolvedValue({ ok: false, reason: "invalid", message: "A stop's frame didn't finish uploading." });
    render(<VideoRoute route={route} />);
    fireEvent.click(screen.getByRole("button", { name: "Save stops" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/didn't finish uploading/);
  });

  it("removes the route after asking", async () => {
    render(<VideoRoute route={route} />);
    fireEvent.click(screen.getByRole("button", { name: /remove route/i }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/library/palaces"));
    expect(removeRoute).toHaveBeenCalledWith("r1");
  });
});
