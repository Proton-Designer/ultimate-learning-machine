/**
 * How a connection's dates are said on the Settings screen. Pure: the time zone and "now" are given. Said by the server (in the person's own
 * time zone) so the page is the same when it is drawn on the server and in the browser.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function dateIn(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "an unknown date";
  const opts = { day: "numeric", month: "short", year: "numeric" } as const;
  try {
    return new Intl.DateTimeFormat("en-GB", { ...opts, timeZone }).format(d);
  } catch {
    return new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" }).format(d);
  }
}

export function createdText(createdAt: string, timeZone: string): string {
  return `Connected ${dateIn(createdAt, timeZone)}`;
}

/** "never used", "used just now", "used 3 hours ago", "used 2 days ago", then the date for anything older than 30 days. */
export function lastUsedText(lastUsedAt: string | null, now: Date, timeZone: string): string {
  if (!lastUsedAt) return "never used";
  const t = Date.parse(lastUsedAt);
  if (Number.isNaN(t)) return "last used at an unknown time";
  const age = now.getTime() - t;
  if (age < MINUTE) return "used just now"; // also a clock a little ahead of ours
  if (age < HOUR) return `used ${Math.floor(age / MINUTE)} minute${Math.floor(age / MINUTE) === 1 ? "" : "s"} ago`;
  if (age < DAY) return `used ${Math.floor(age / HOUR)} hour${Math.floor(age / HOUR) === 1 ? "" : "s"} ago`;
  if (age < 30 * DAY) return `used ${Math.floor(age / DAY)} day${Math.floor(age / DAY) === 1 ? "" : "s"} ago`;
  return `last used ${dateIn(lastUsedAt, timeZone)}`;
}
