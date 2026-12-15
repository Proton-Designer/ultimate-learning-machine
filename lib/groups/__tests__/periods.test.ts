// @vitest-environment node
import { describe, expect, it } from "vitest";
import { monthStartOf, periodInfo, periodPoints, stillCounts, weekStartOf } from "../periods";
import { freshen, leaderboard, shortCount, type GroupMember } from "../rules";
import { XP_APPLIED, XP_RECALL, XP_TEST, xpOf } from "@/lib/self-mastery/xp/rule";

const none = { recalls: [], remembered: [], applied: [], passed: [] };
// Wednesday 16 December 2026, noon in New York
const NOW = new Date("2026-12-16T17:00:00Z");

describe("periods", () => {
  it("the week starts on Monday and the month on the 1st", () => {
    expect(weekStartOf("2026-12-16")).toBe("2026-12-14"); // Wednesday
    expect(weekStartOf("2026-12-14")).toBe("2026-12-14"); // Monday
    expect(weekStartOf("2026-12-20")).toBe("2026-12-14"); // Sunday
    expect(weekStartOf("2027-01-01")).toBe("2026-12-28"); // across a year
    expect(monthStartOf("2026-12-16")).toBe("2026-12-01");
  });

  it("counts points from Monday and from the 1st, by the same once-only rule as all points", () => {
    const rows = {
      ...none,
      recalls: [
        { cardId: "a", at: "2026-12-16T14:00:00Z" }, // this week
        { cardId: "a", at: "2026-12-16T15:00:00Z" }, // same card, same day: nothing more
        { cardId: "b", at: "2026-12-13T14:00:00Z" }, // last Sunday: this month, not this week
        { cardId: "c", at: "2026-11-30T14:00:00Z" }, // last month
      ],
      applied: [
        { lessonId: "l", at: "2026-11-20T10:00:00Z" }, // first counted last month
        { lessonId: "l", at: "2026-12-15T10:00:00Z" }, // so this one counts nowhere
      ],
      passed: [{ bookId: "k", at: "2026-12-02T10:00:00Z" }],
    };
    expect(periodPoints(rows, "America/New_York", NOW)).toEqual({ week: XP_RECALL, month: 2 * XP_RECALL + XP_TEST });
    expect(xpOf(rows, "America/New_York", NOW).total).toBe(3 * XP_RECALL + XP_APPLIED + XP_TEST);
  });

  it("uses the person's own time zone at the boundary", () => {
    // Monday 14 Dec 03:00 UTC is still Sunday evening in New York
    const rows = { ...none, recalls: [{ cardId: "a", at: "2026-12-14T03:00:00Z" }] };
    expect(periodPoints(rows, "UTC", NOW).week).toBe(XP_RECALL);
    expect(periodPoints(rows, "America/New_York", NOW).week).toBe(0);
  });

  it("says when each period starts again", () => {
    expect(periodInfo("UTC", new Date("2026-12-14T10:00:00Z"))).toEqual({ weekDaysLeft: 7, monthResets: "Jan 1" });
    expect(periodInfo("UTC", new Date("2026-12-20T10:00:00Z")).weekDaysLeft).toBe(1);
    expect(periodInfo("UTC", new Date("2027-02-03T10:00:00Z")).monthResets).toBe("Mar 1");
  });

  it("numbers sent before this week, this month or today no longer count", () => {
    expect(stillCounts("2026-12-15T10:00:00Z", "UTC", NOW)).toEqual({ week: true, month: true, today: false });
    expect(stillCounts("2026-12-16T09:00:00Z", "UTC", NOW)).toEqual({ week: true, month: true, today: true });
    expect(stillCounts("2026-12-10T10:00:00Z", "UTC", NOW)).toEqual({ week: false, month: true, today: false });
    expect(stillCounts("2026-11-30T10:00:00Z", "UTC", NOW)).toEqual({ week: false, month: false, today: false });
    expect(stillCounts(null, "UTC", NOW)).toEqual({ week: true, month: true, today: false });
  });
});

const m = (over: Partial<GroupMember> = {}): GroupMember => ({ userId: "x", name: "X", showPoints: true, points: 10, week: 5, month: 8, showReading: false, reading: null, updatedAt: null, ...over });

describe("rules", () => {
  it("freshen zeroes an ended week, month and day, and keeps the rest", () => {
    const stale = freshen(m({ updatedAt: "2026-11-30T10:00:00Z", showReading: true, reading: { title: "Grit", pct: 40, wordsToday: 900 } }), "UTC", NOW);
    expect([stale.points, stale.week, stale.month, stale.reading]).toEqual([10, 0, 0, { title: "Grit", pct: 40, wordsToday: 0 }]);
    const fresh = freshen(m({ updatedAt: "2026-12-16T09:00:00Z", showReading: true, reading: { title: "Grit", pct: 40, wordsToday: 900 } }), "UTC", NOW);
    expect([fresh.week, fresh.month, fresh.reading?.wordsToday]).toEqual([5, 8, 900]);
    expect(freshen(m({ week: null, month: null, points: null, showPoints: false }), "UTC", NOW)).toMatchObject({ week: null, month: null });
  });

  it("the leaderboard ranks by the chosen period, and only those who show points", () => {
    const all = [m({ userId: "1", name: "A", week: 9, month: 9 }), m({ userId: "2", name: "B", week: 1, month: 50 }), m({ userId: "3", name: "C", showPoints: false, points: null })];
    expect(leaderboard(all, "week").map((x) => x.name)).toEqual(["A", "B"]);
    expect(leaderboard(all, "month").map((x) => x.name)).toEqual(["B", "A"]);
  });

  it("short word counts", () => {
    expect([0, 950, 1000, 3149, 9999, 12_400, -5].map(shortCount)).toEqual(["0", "950", "1k", "3.1k", "9.9k", "12k", "0"]);
  });
});
