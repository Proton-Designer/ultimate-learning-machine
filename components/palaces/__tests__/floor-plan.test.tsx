import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CURRENT_HOUSE } from "@/lib/self-mastery/palaces/house";
import { FloorPlan } from "../house/floor-plan";

const house = CURRENT_HOUSE;

describe("the floor plan", () => {
  it("draws every room, every wall and 20 numbered places, each named in a <title>", () => {
    const { container } = render(<FloorPlan house={house} at={0} onSelect={() => {}} />);
    for (const room of house.rooms) expect(screen.getByText(room.name)).toBeTruthy();
    expect(container.querySelectorAll("line")).toHaveLength(house.walls.length);
    const titles = Array.from(container.querySelectorAll("title")).map((t) => t.textContent);
    expect(titles).toHaveLength(20);
    expect(titles[0]).toBe(`1. ${house.places[0]!.name}`);
    expect(titles[19]).toBe(`20. ${house.places[19]!.name}`);
  });

  it("marks the current place", () => {
    render(<FloorPlan house={house} at={7} onSelect={() => {}} />);
    expect(screen.getByTestId("plan-place-7").getAttribute("aria-current")).toBe("location");
    expect(screen.getByTestId("plan-place-6").getAttribute("aria-current")).toBeNull();
  });

  it("makes only the previous and next places buttons; they call onSelect by click, Enter and Space", () => {
    const onSelect = vi.fn();
    render(<FloorPlan house={house} at={7} onSelect={onSelect} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(2);
    const back = screen.getByRole("button", { name: `Back to place 7: ${house.places[6]!.name}` });
    const on = screen.getByRole("button", { name: `On to place 9: ${house.places[8]!.name}` });
    expect(back.getAttribute("tabindex")).toBe("0");
    fireEvent.click(back);
    fireEvent.keyDown(on, { key: "Enter" });
    fireEvent.keyDown(on, { key: " " });
    fireEvent.keyDown(on, { key: "ArrowRight" });
    expect(onSelect.mock.calls).toEqual([[6], [8], [8]]);
  });

  it("has no back button at the first place and no next button at the last", () => {
    const { rerender } = render(<FloorPlan house={house} at={0} onSelect={() => {}} />);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    rerender(<FloorPlan house={house} at={19} onSelect={() => {}} />);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button").getAttribute("aria-label")).toMatch(/^Back to place 19/);
  });
});
