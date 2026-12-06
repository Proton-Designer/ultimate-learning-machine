import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const seekTo = vi.fn(async (v: HTMLVideoElement, ms: number) => {
  v.currentTime = ms / 1000;
});
vi.mock("@/lib/self-mastery/palaces/walk-files", () => ({ seekTo: (v: HTMLVideoElement, ms: number) => seekTo(v, ms) }));

import { VideoView } from "../video-view";

let play: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  seekTo.mockClear();
  play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const times = [2000, 9000, 30_000];
const card = { place: "Fridge", title: "Habits beat goals", lines: ["A giant clock on the fridge"] };

describe("the recorded walk on the walk screens", () => {
  it("arrives at the first stop from a moment before it, and shows the card", async () => {
    render(<VideoView src="https://signed/v.mp4" times={times} at={0} card={card} label="Walk" />);
    await waitFor(() => expect(seekTo).toHaveBeenCalled());
    expect(seekTo.mock.calls[0]![1]).toBe(0);
    expect(play).toHaveBeenCalled();
    expect(screen.getByTestId("video-card-title").textContent).toBe("Habits beat goals");
    expect(screen.getByText(/Place 1 · Fridge/)).toBeTruthy();
  });

  it("walks on from the last stop to the next one", async () => {
    const { rerender } = render(<VideoView src="https://signed/v.mp4" times={times} at={0} card={card} label="Walk" />);
    await waitFor(() => expect(seekTo).toHaveBeenCalled());
    seekTo.mockClear();
    rerender(<VideoView src="https://signed/v.mp4" times={times} at={1} card={card} label="Walk" />);
    await waitFor(() => expect(seekTo).toHaveBeenCalled());
    expect(seekTo.mock.calls[0]![1]).toBe(2000);
  });

  it("jumps back to a little before an earlier stop when walking backward", async () => {
    const { rerender } = render(<VideoView src="https://signed/v.mp4" times={times} at={2} card={card} label="Walk" />);
    await waitFor(() => expect(seekTo).toHaveBeenCalled());
    seekTo.mockClear();
    rerender(<VideoView src="https://signed/v.mp4" times={times} at={1} card={card} label="Walk" />);
    await waitFor(() => expect(seekTo).toHaveBeenCalled());
    expect(seekTo.mock.calls[0]![1]).toBe(6500);
  });

  it("hides the item in recall until it is shown", () => {
    render(<VideoView src="https://signed/v.mp4" times={times} at={0} card={{ ...card, hidden: true }} label="Recall" />);
    expect(screen.getByTestId("video-card-title").textContent).toBe("?");
    expect(screen.queryByText("A giant clock on the fridge")).toBeNull();
  });
});
