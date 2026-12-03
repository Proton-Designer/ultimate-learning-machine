import type { Counts } from "@/lib/self-mastery/recall/rules";

/** "Remembered n of all", by what is marked. */
export function summary(c: Counts): string {
  return `Remembered ${c.remembered} of ${c.total} · partly ${c.partly} · missed ${c.missed}${c.unmarked > 0 ? ` · ${c.unmarked} not marked` : ""}`;
}
