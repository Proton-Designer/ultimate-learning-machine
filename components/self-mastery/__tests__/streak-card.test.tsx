import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StreakCard, STREAK_FAILED, STREAK_RULE, streakWords } from "../streak-card";

const s = { days: 3, longest: 9, today: true, freezeNeeded: false, freezeReady: true };

describe("StreakCard", () => {
  it("shows the days, the longest and the rule", () => {
    render(<StreakCard streak={s} />);
    expect(screen.getByText(/3 days/)).toHaveTextContent("3 days longest 9");
    expect(screen.getByText(STREAK_RULE)).toBeInTheDocument();
  });
  it("one day is one day", () => {
    render(<StreakCard streak={{ ...s, days: 1 }} />);
    expect(screen.getByText(/^1 day$/)).toBeInTheDocument();
  });
  it("a streak that couldn't be read is said, not shown as none", () => {
    render(<StreakCard streak={null} />);
    expect(screen.getByText(STREAK_FAILED)).toBeInTheDocument();
    expect(screen.queryByText(/longest/)).not.toBeInTheDocument();
  });
  it("says what to do today", () => {
    expect(streakWords({ ...s, days: 0, today: false })).toMatch(/start a streak/);
    expect(streakWords({ ...s, today: false, freezeNeeded: true })).toMatch(/missed yesterday.*freeze covers it/);
    expect(streakWords({ ...s, today: false })).toMatch(/keep it going/);
    expect(streakWords(s)).toMatch(/freeze is ready/);
    expect(streakWords({ ...s, freezeReady: false })).toMatch(/freeze is used/);
  });
});
