import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/(app)/library/palaces/palace-actions", () => ({ saveVideoRoute: vi.fn() }));

import { WALK_TIPS, WalkRecorder } from "../walk-recorder";

describe("recording a walk", () => {
  it("opens with the filming tips, the camera button and the upload choice", () => {
    render(<WalkRecorder userId="u1" />);
    for (const tip of WALK_TIPS) expect(screen.getByText(tip)).toBeTruthy();
    expect(screen.getByRole("button", { name: /open the camera/i })).toBeTruthy();
    expect(screen.getByText(/upload a video instead/i)).toBeTruthy();
  });

  it("says so when the browser can't record, and points to the upload", () => {
    render(<WalkRecorder userId="u1" />);
    fireEvent.click(screen.getByRole("button", { name: /open the camera/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/can't record video/i);
  });

  it("refuses a file that isn't a video, and one over 50 MB", async () => {
    const { container } = render(<WalkRecorder userId="u1" />);
    const input = container.querySelector("input[type=file]") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "notes.txt", { type: "text/plain" })] } });
    expect((await screen.findByRole("alert")).textContent).toMatch(/isn't a video/i);
    const big = new File(["x"], "walk.mp4", { type: "video/mp4" });
    Object.defineProperty(big, "size", { value: 60 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [big] } });
    expect((await screen.findByRole("alert")).textContent).toMatch(/over 50 MB/i);
  });
});
