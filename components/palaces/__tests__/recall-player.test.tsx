import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RecallPlayer } from "../recall-player";

const logRecallWalk = vi.fn();
vi.mock("@/app/(app)/library/palaces/palace-actions", () => ({ logRecallWalk: (...a: unknown[]) => logRecallWalk(...a) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const stops = [
  { spotId: "s1", position: 1, place: "Feet", item: "Milk", detail: "", image: "Milk floods your feet" },
  { spotId: "s2", position: 2, place: "Knees", item: "Bread", detail: "", image: "" },
  { spotId: "s3", position: 3, place: "Thighs", item: "Eggs", detail: "", image: "" },
];
const place = () => screen.getByRole("heading", { level: 1 }).textContent;
const reveal = () => fireEvent.click(screen.getByRole("button", { name: /Show what/ }));
const mark = async (name: "Got it" | "Missed") => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  logRecallWalk.mockResolvedValue({ ok: true, total: 3, recalled: 2 });
});

describe("recalling a palace", () => {
  it("shows only the place until revealed; the typed answer is never sent", async () => {
    render(<RecallPlayer palaceId="pal" title="T" direction="forward" stops={stops} />);
    expect(place()).toBe("Feet");
    expect(screen.queryByText("Milk")).toBeNull();
    fireEvent.change(screen.getByLabelText("What is here?"), { target: { value: "milk, I think" } });
    reveal();
    expect(screen.getByTestId("recall-answer").textContent).toContain("Milk");
    await mark("Got it");
    expect(place()).toBe("Knees");
    expect((screen.getByLabelText("What is here?") as HTMLTextAreaElement).value).toBe("");
    reveal();
    await mark("Missed");
    reveal();
    await mark("Got it");
    expect(logRecallWalk).toHaveBeenCalledTimes(1);
    expect(logRecallWalk).toHaveBeenCalledWith("pal", "forward", ["s2"]);
    expect(JSON.stringify(logRecallWalk.mock.calls)).not.toContain("I think");
    expect(screen.getByTestId("recall-score").textContent).toContain("2 of 3");
    expect(screen.getByRole("link", { name: "Fix the picture" }).getAttribute("href")).toBe("/library/palaces/pal?edit=s2#spot-s2");
    expect(screen.getByRole("status").textContent).toBe("Score saved.");
  });

  it("backward starts at the last place", () => {
    render(<RecallPlayer palaceId="pal" title="T" direction="backward" stops={stops} />);
    expect(place()).toBe("Thighs");
  });

  it("a failed save is shown with a way to save again; the score stays", async () => {
    logRecallWalk.mockResolvedValueOnce({ ok: false, message: "Your score couldn't be saved. Try again." });
    render(<RecallPlayer palaceId="pal" title="T" direction="forward" stops={stops.slice(0, 1)} />);
    reveal();
    await mark("Missed");
    expect(screen.getByRole("alert").textContent).toContain("couldn't be saved");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save the score again" }));
    });
    expect(logRecallWalk).toHaveBeenLastCalledWith("pal", "forward", ["s1"]);
    expect(screen.getByRole("status").textContent).toBe("Score saved.");
  });

  it("nothing placed: says so, nothing logged", () => {
    render(<RecallPlayer palaceId="pal" title="T" direction="forward" stops={[]} />);
    expect(screen.getByTestId("recall-empty")).toBeTruthy();
    expect(logRecallWalk).not.toHaveBeenCalled();
  });
});
