// Importance ranking of a book's ideas (card F16): the groups, the limit on core ideas and the reading of the AI's answer. Pure.
import { z } from "zod";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";

export const TIERS = ["core", "useful", "nice"] as const;
export type Tier = (typeof TIERS)[number];
export const TIER_WORDS: Record<Tier, string> = { core: "Core", useful: "Useful", nice: "Nice to know" };
export const isTier = (v: unknown): v is Tier => (TIERS as readonly unknown[]).includes(v);

/** The most ideas one request ranks. */
export const MAX_IDEAS = 100;
export const MAX_REASON_CHARS = 160;

/** A fifth of the ideas, rounded up, and at least one (the database holds the same limit). */
export const coreAllowed = (ideas: number) => Math.max(1, Math.ceil(ideas / 5));

export interface Ranked {
  /** The idea's number in the list that was sent. */
  n: number;
  tier: Tier;
  reason: string;
}

const Answer = z.object({ ideas: z.array(z.object({ n: z.number(), group: z.string(), reason: z.string() })) });

function reasonOf(raw: string): string {
  const text = storable(raw).replace(/\s+/g, " ").trim();
  return text.length > MAX_REASON_CHARS ? `${cutWhole(text, MAX_REASON_CHARS - 1).trimEnd()}…` : text;
}

/**
 * The AI's answer for `asked` ideas, or null when it is not a whole ranking: every number from 1 to `asked` exactly once, each in one of the three groups with a
 * reason. Core ideas beyond the limit become useful, the ones the answer lists last (it is asked to list the most important first); `lowered` counts them.
 */
export function readRanking(content: string, asked: number): { ranked: Ranked[]; lowered: number } | null {
  const text = content.trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = Answer.safeParse(json);
  if (!parsed.success || parsed.data.ideas.length !== asked) return null;
  const seen = new Set<number>();
  const ranked: Ranked[] = [];
  let core = 0;
  let lowered = 0;
  for (const { n, group, reason } of parsed.data.ideas) {
    if (!Number.isInteger(n) || n < 1 || n > asked || seen.has(n) || !isTier(group)) return null;
    seen.add(n);
    const why = reasonOf(reason);
    if (!why) return null;
    let tier: Tier = group;
    if (tier === "core" && ++core > coreAllowed(asked)) {
      tier = "useful";
      lowered++;
    }
    ranked.push({ n, tier, reason: why });
  }
  return { ranked, lowered };
}

const PLACE: Record<Tier, number> = { core: 0, useful: 1, nice: 2 };

/** Core first, then useful, then nice to know, then what has no group; within each the order given. */
export function coreFirst<T>(items: readonly T[], tierOf: (item: T) => Tier | undefined): T[] {
  const place = (item: T) => {
    const t = tierOf(item);
    return t === undefined ? 3 : PLACE[t];
  };
  return [...items].sort((a, b) => place(a) - place(b));
}
