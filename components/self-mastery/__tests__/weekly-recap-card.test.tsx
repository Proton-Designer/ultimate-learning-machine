import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { WeeklyRecapCard } from "../weekly-recap-card";
import type { WeeklyRecap } from "@/lib/self-mastery/weekly-recap";

const ok = (over: Partial<Extract<WeeklyRecap, { kind: "ok" }>> = {}): WeeklyRecap => ({
  kind: "ok", weekStart: "2026-11-22", weekEnd: "2026-11-28", reviews: 42, daysStudied: 5, rememberedPct: 86, trend: "up", changePoints: 4, strongestBook: null, weakestBook: null, ...over,
});

describe("WeeklyRecapCard", () => {
  it("shows the week, the share remembered, the reviews and days, and the change", () => {
    render(<WeeklyRecapCard recap={ok()} />);
    const card = screen.getByTestId("weekly-recap-card");
    expect(card).toHaveTextContent("Nov 22 – Nov 28");
    expect(screen.getByTestId("weekly-recap-remembered")).toHaveTextContent("86% remembered");
    expect(card).toHaveTextContent("42 reviews on 5 days of 7");
    expect(screen.getByTestId("weekly-recap-change")).toHaveTextContent("Up 4 points from the week before.");
  });
  it("says in plain words what 'remembered' means (a review not rated Again), and not on the too-little card where there is no percentage", () => {
    const { rerender } = render(<WeeklyRecapCard recap={ok()} />);
    expect(screen.getByTestId("weekly-recap-definition")).toHaveTextContent("Remembered means you didn't rate it Again.");
    rerender(<WeeklyRecapCard recap={{ kind: "too_little", weekStart: "2026-11-22", weekEnd: "2026-11-28", reviews: 3, daysStudied: 2, needed: 10 }} />);
    expect(screen.queryByTestId("weekly-recap-definition")).toBeNull();
  });
  it("says down, about the same, and 'nothing to compare with' in words", () => {
    const { rerender } = render(<WeeklyRecapCard recap={ok({ trend: "down", changePoints: -1 })} />);
    expect(screen.getByTestId("weekly-recap-change")).toHaveTextContent("Down 1 point from the week before.");
    rerender(<WeeklyRecapCard recap={ok({ trend: "flat", changePoints: 0 })} />);
    expect(screen.getByTestId("weekly-recap-change")).toHaveTextContent("About the same as the week before.");
    rerender(<WeeklyRecapCard recap={ok({ trend: "none", changePoints: null })} />);
    expect(screen.getByTestId("weekly-recap-change")).toHaveTextContent("Nothing to compare with");
    expect(screen.getByTestId("weekly-recap-change")).not.toHaveTextContent(/up|down/i);
  });
  it("names strongest and weakest books when given", () => {
    render(<WeeklyRecapCard recap={ok({ strongestBook: { title: "Deep Work", rememberedPct: 95 }, weakestBook: { title: "Meditations", rememberedPct: 60 } })} />);
    expect(screen.getByTestId("weekly-recap-strongest")).toHaveTextContent("Strongest: Deep Work (95%)");
    expect(screen.getByTestId("weekly-recap-weakest")).toHaveTextContent("Weakest: Meditations (60%)");
  });
  it("shows no book lines when none are named", () => {
    render(<WeeklyRecapCard recap={ok()} />);
    expect(screen.queryByTestId("weekly-recap-strongest")).toBeNull();
  });
  it("too little history: says so plainly, with the real count and no percentage", () => {
    render(<WeeklyRecapCard recap={{ kind: "too_little", weekStart: "2026-11-22", weekEnd: "2026-11-28", reviews: 3, daysStudied: 2, needed: 10 }} />);
    const text = screen.getByTestId("weekly-recap-too-little").textContent ?? "";
    expect(text).toContain("Only 3 reviews last week");
    expect(text).toContain("at least 10");
    expect(screen.getByTestId("weekly-recap-card").textContent).not.toMatch(/%/);
    expect(screen.queryByTestId("weekly-recap-remembered")).toBeNull();
  });
  it("no reviews at all is its own plain sentence; one review is singular", () => {
    const { rerender } = render(<WeeklyRecapCard recap={{ kind: "too_little", weekStart: "2026-11-22", weekEnd: "2026-11-28", reviews: 0, daysStudied: 0, needed: 10 }} />);
    expect(screen.getByTestId("weekly-recap-too-little")).toHaveTextContent("No reviews last week.");
    rerender(<WeeklyRecapCard recap={{ kind: "too_little", weekStart: "2026-11-22", weekEnd: "2026-11-28", reviews: 1, daysStudied: 1, needed: 10 }} />);
    expect(screen.getByTestId("weekly-recap-too-little")).toHaveTextContent("Only 1 review last week");
  });
  it("could not be worked out (null): says so and shows no numbers", () => {
    render(<WeeklyRecapCard recap={null} />);
    expect(screen.getByRole("status")).toHaveTextContent("isn't available right now");
    expect(screen.getByTestId("weekly-recap-card").textContent).not.toMatch(/\d/);
  });
});
