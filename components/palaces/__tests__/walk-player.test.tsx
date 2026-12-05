import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WalkPlayer, spoken } from "../walk-player";

const logLearnWalk = vi.fn();
vi.mock("@/app/(app)/library/palaces/palace-actions", () => ({ logLearnWalk: (...a: unknown[]) => logLearnWalk(...a) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const stops = [
  { position: 1, place: "Feet", item: "Milk", detail: "", image: "Milk floods your feet" },
  { position: 3, place: "Thighs", item: "Bread", detail: "seeded", image: "" },
];
const place = () => screen.getByRole("heading", { level: 1 }).textContent;
const next = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /Next|Finish/ }));
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  logLearnWalk.mockResolvedValue({ ok: true });
});

describe("walking a palace", () => {
  it("reads place, item and picture aloud, in that order", () => {
    expect(spoken(stops[0]!)).toBe("Feet. Milk. Milk floods your feet");
    expect(spoken(stops[1]!)).toBe("Thighs. Bread");
  });

  it("forward one place at a time, then backward; each direction is logged once", async () => {
    render(<WalkPlayer palaceId="pal" title="T" stops={stops} />);
    expect(place()).toBe("Feet");
    expect(screen.getByRole("button", { name: /Back/ })).toHaveProperty("disabled", true);
    await next();
    expect(place()).toBe("Thighs");
    await next();
    expect(logLearnWalk).toHaveBeenCalledWith("pal", "forward");
    expect(screen.getByTestId("walk-between")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Walk it backward" }));
    expect(place()).toBe("Thighs");
    await next();
    expect(place()).toBe("Feet");
    await next();
    expect(logLearnWalk).toHaveBeenLastCalledWith("pal", "backward");
    expect(logLearnWalk).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("walk-done")).toBeTruthy();
  });

  it("arrow keys and swipes move between places", () => {
    render(<WalkPlayer palaceId="pal" title="T" stops={stops} />);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(place()).toBe("Thighs");
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(place()).toBe("Feet");
    const card = screen.getByTestId("walk-stop");
    fireEvent.touchStart(card, { touches: [{ clientX: 300 }] });
    fireEvent.touchEnd(card, { changedTouches: [{ clientX: 200 }] });
    expect(place()).toBe("Thighs");
    fireEvent.touchStart(card, { touches: [{ clientX: 200 }] });
    fireEvent.touchEnd(card, { changedTouches: [{ clientX: 190 }] });
    expect(place()).toBe("Thighs");
  });

  it("a failed log is shown, and the walk goes on", async () => {
    logLearnWalk.mockResolvedValue({ ok: false, message: "Your walk couldn't be saved." });
    render(<WalkPlayer palaceId="pal" title="T" stops={stops.slice(0, 1)} />);
    await next();
    expect(screen.getByRole("alert").textContent).toContain("couldn't be saved");
    expect(screen.getByRole("button", { name: "Walk it backward" })).toBeTruthy();
  });

  it("nothing placed: says so, nothing logged", () => {
    render(<WalkPlayer palaceId="pal" title="T" stops={[]} />);
    expect(screen.getByTestId("walk-empty")).toBeTruthy();
    expect(logLearnWalk).not.toHaveBeenCalled();
  });
});
