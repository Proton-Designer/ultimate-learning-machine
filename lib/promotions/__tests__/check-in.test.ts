import { describe, expect, it } from "vitest";
import { CHECK_IN_DAYS, checkInDueAt, dayLabel, dueAgain, safeTimezone } from "../check-in";

describe("when the check-in is due", () => {
  it("is 3 days: the number is one named constant", () => {
    expect(CHECK_IN_DAYS).toBe(3);
  });

  it("is the start of the local day, 3 local days after today, in the person's own time zone", () => {
    // 2026-12-02 22:30 in Chicago (UTC-6) is 2026-12-03 04:30Z: for this person it is still the 2nd, so the 5th at local midnight = 06:00Z
    expect(checkInDueAt(new Date("2026-12-03T04:30:00Z"), "America/Chicago").toISOString()).toBe("2026-12-05T06:00:00.000Z");
    // the same instant for someone in UTC is already the 3rd, so the 6th at 00:00Z
    expect(checkInDueAt(new Date("2026-12-03T04:30:00Z"), "UTC").toISOString()).toBe("2026-12-06T00:00:00.000Z");
    // a zone ahead of UTC (Tokyo, UTC+9): 04:30Z is 13:30 on the 3rd there, so the 6th at local midnight = 2026-12-05T15:00Z
    expect(checkInDueAt(new Date("2026-12-03T04:30:00Z"), "Asia/Tokyo").toISOString()).toBe("2026-12-05T15:00:00.000Z");
  });

  it("follows a change of clocks (the local day starts at midnight on both sides of it)", () => {
    // US clocks go forward on 2027-03-14: starting on 2027-03-12 in Chicago, the 15th at local midnight is 05:00Z (UTC-5 by then)
    expect(checkInDueAt(new Date("2027-03-12T18:00:00Z"), "America/Chicago").toISOString()).toBe("2027-03-15T05:00:00.000Z");
  });

  it("a bad or missing time zone name falls back to UTC instead of failing", () => {
    expect(safeTimezone("Not/AZone")).toBe("UTC");
    expect(safeTimezone(undefined)).toBe("UTC");
    expect(safeTimezone("")).toBe("UTC");
    expect(safeTimezone("America/Chicago")).toBe("America/Chicago");
  });
});

describe("a 'still testing' answer waits before the card comes back", () => {
  it("comes back after 3 local days, not before", () => {
    const answered = new Date("2026-12-02T15:00:00Z"); // the 2nd in Chicago
    expect(dueAgain(answered, new Date("2026-12-04T15:00:00Z"), "America/Chicago")).toBe(false); // the 4th
    expect(dueAgain(answered, new Date("2026-12-05T06:30:00Z"), "America/Chicago")).toBe(true); // the 5th, just after local midnight
    expect(dueAgain(answered, new Date("2026-12-05T05:30:00Z"), "America/Chicago")).toBe(false); // still the 4th for this person
  });
});

describe("dates are written in the person's own time zone", () => {
  it("the same instant is a different day in different places", () => {
    const t = new Date("2026-12-05T03:00:00Z");
    expect(dayLabel(t, "America/Chicago")).toBe("Friday, December 4");
    expect(dayLabel(t, "UTC")).toBe("Saturday, December 5");
  });
});
