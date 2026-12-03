import { describe, expect, it } from "vitest";
import { createdText, lastUsedText } from "../connection-display";

const NOW = new Date("2026-12-03T12:00:00Z");
describe("createdText", () => {
  it("says the date in the person's own time zone (the same instant is a different day elsewhere)", () => {
    expect(createdText("2026-12-01T23:30:00Z", "UTC")).toBe("Connected 1 Dec 2026");
    expect(createdText("2026-12-01T23:30:00Z", "Asia/Tokyo")).toBe("Connected 2 Dec 2026");
  });
  it("an unknown time zone falls back to UTC and a bad date is said as unknown, never 'Invalid Date'", () => {
    expect(createdText("2026-12-01T10:00:00Z", "Not/AZone")).toBe("Connected 1 Dec 2026");
    expect(createdText("nonsense", "UTC")).toBe("Connected an unknown date");
  });
});
describe("lastUsedText", () => {
  const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
  it("never used when there is no time", () => expect(lastUsedText(null, NOW, "UTC")).toBe("never used"));
  it("just now under a minute, also for a clock a little ahead", () => {
    expect(lastUsedText(ago(30_000), NOW, "UTC")).toBe("used just now");
    expect(lastUsedText(ago(-5_000), NOW, "UTC")).toBe("used just now");
  });
  it("minutes, hours and days, singular and plural", () => {
    expect(lastUsedText(ago(60_000), NOW, "UTC")).toBe("used 1 minute ago");
    expect(lastUsedText(ago(5 * 60_000), NOW, "UTC")).toBe("used 5 minutes ago");
    expect(lastUsedText(ago(3_600_000), NOW, "UTC")).toBe("used 1 hour ago");
    expect(lastUsedText(ago(5 * 3_600_000), NOW, "UTC")).toBe("used 5 hours ago");
    expect(lastUsedText(ago(86_400_000), NOW, "UTC")).toBe("used 1 day ago");
    expect(lastUsedText(ago(29 * 86_400_000), NOW, "UTC")).toBe("used 29 days ago");
  });
  it("older than 30 days: the date; a bad time is said as unknown", () => {
    expect(lastUsedText("2026-10-01T10:00:00Z", NOW, "UTC")).toBe("last used 1 Oct 2026");
    expect(lastUsedText("garbage", NOW, "UTC")).toBe("last used at an unknown time");
  });
});
