import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DUE_FAILED, DuePalaces, walkHref } from "../due-palaces";
import { MISSED_FAILED, MissedPlaces } from "../missed-places";

const due = (id: string, step: number, spots = 3) => ({ id, title: `Palace ${id}`, spotCount: spots, ladderStep: step, dueAt: "2026-12-05T00:00:00Z" });

describe("palace walks due, on Review", () => {
  it("right after learning: the backward walk; later: an ordinary recall", () => {
    expect(walkHref({ id: "p", ladderStep: 1 })).toBe("/library/palaces/p/walk?mode=recall&dir=backward");
    expect(walkHref({ id: "p", ladderStep: 4 })).toBe("/library/palaces/p/walk?mode=recall");
  });

  it("lists each due palace with the total of places", () => {
    render(<DuePalaces due={{ available: true, palaces: [due("a", 1), due("b", 5, 1)] }} />);
    expect(screen.getByTestId("due-palaces").textContent).toContain("2 palaces, 4 places in all");
    expect(screen.getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual(["/library/palaces/a/walk?mode=recall&dir=backward", "/library/palaces/b/walk?mode=recall"]);
  });

  it("nothing due or not set up: nothing shown; a failed read is said", () => {
    const { container, rerender } = render(<DuePalaces due={{ available: true, palaces: [] }} />);
    expect(container.textContent).toBe("");
    rerender(<DuePalaces due={{ available: false, palaces: [] }} />);
    expect(container.textContent).toBe("");
    rerender(<DuePalaces due={null} />);
    expect(screen.getByRole("status").textContent).toBe(DUE_FAILED);
  });
});

describe("missed palace places, on Weak spots", () => {
  it("each with its palace and a link to fix its picture", () => {
    render(<MissedPlaces missed={{ available: true, places: [{ palaceId: "A", palaceTitle: "Shopping", spotId: "s1", place: "Fridge", item: "Milk", walkedAt: "x" }] }} />);
    expect(screen.getByTestId("missed-place").textContent).toContain("Fridge: Milk");
    expect(screen.getByRole("link", { name: "Fix the picture" }).getAttribute("href")).toBe("/library/palaces/A?edit=s1#spot-s1");
  });
  it("none: nothing shown; a failed read is said", () => {
    const { container, rerender } = render(<MissedPlaces missed={{ available: true, places: [] }} />);
    expect(container.textContent).toBe("");
    rerender(<MissedPlaces missed={null} />);
    expect(screen.getByRole("status").textContent).toBe(MISSED_FAILED);
  });
});
