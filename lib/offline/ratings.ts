// The browser's side of ratings kept from practice without internet. One localStorage entry per rating, so that two tabs can never overwrite each other's.
import { KEEP_DAYS, NEWS_PREFIX, RATING_PREFIX, readRating, type KeptRating, type News, type Outcome, type SentRating } from "./ratings-rules";

/** Told to every screen in this tab that shows a number of waiting ratings. */
export const RATINGS_CHANGED = "ulm-ratings-changed";

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
const changed = () => window.dispatchEvent(new Event(RATINGS_CHANGED));

function keys(s: Storage, prefix: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k?.startsWith(prefix)) out.push(k);
  }
  return out;
}

/** This person's waiting ratings, oldest first. Nobody else's is ever handed out. */
export function waitingRatings(userId: string): KeptRating[] {
  const s = store();
  if (!s) return [];
  return keys(s, RATING_PREFIX)
    .flatMap((k) => {
      const r = readRating(s.getItem(k));
      return r && r.owner === userId ? [r] : [];
    })
    .sort((a, b) => a.at - b.at);
}

/** Removes what can't be read, and other people's ratings once they are too old to be saved anyway. This person's own old ones are sent and answered. */
export function tidyRatings(userId: string, now: number = Date.now()): void {
  const s = store();
  if (!s) return;
  for (const k of keys(s, RATING_PREFIX)) {
    const r = readRating(s.getItem(k));
    if (!r || (r.owner !== userId && now - r.at > KEEP_DAYS * 86_400_000)) s.removeItem(k);
  }
}

export const toSend = (r: KeptRating, now: number = Date.now()): SentRating => ({ id: r.id, card: r.card, rating: r.rating, ago: Math.round((now - r.at) / 1000), elapsed: r.elapsed, downloadedAt: r.downloadedAt });

export function readNews(userId: string): News {
  try {
    return JSON.parse(store()?.getItem(NEWS_PREFIX + userId) ?? "{}") as News;
  } catch {
    return {};
  }
}
export function clearNews(userId: string): void {
  store()?.removeItem(NEWS_PREFIX + userId);
}

/** Takes answered ratings off the device and notes what happened. One that another tab took off already is not counted a second time. */
export function settle(userId: string, results: readonly { id: string; outcome: Outcome }[]): void {
  const s = store();
  if (!s) return;
  const news = readNews(userId);
  for (const { id, outcome } of results) {
    if (s.getItem(RATING_PREFIX + id) === null) continue;
    s.removeItem(RATING_PREFIX + id);
    const kind = outcome === "already" ? "saved" : outcome;
    news[kind] = (news[kind] ?? 0) + 1;
  }
  if (Object.keys(news).length > 0) s.setItem(NEWS_PREFIX + userId, JSON.stringify(news));
  changed();
}

/** Signing out, or deleting the account: this person's waiting ratings and notes leave the device. Never throws. */
export function forgetRatings(userId: string): void {
  try {
    const s = store();
    if (!s) return;
    for (const r of waitingRatings(userId)) s.removeItem(RATING_PREFIX + r.id);
    clearNews(userId);
    changed();
  } catch {
    // signing out must always work
  }
}
