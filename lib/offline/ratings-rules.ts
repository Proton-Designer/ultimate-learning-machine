// Ratings given while practising without internet: the numbers both the browser and the server go by. Pure. public/sw.js (the no-internet page) holds the
// same names and numbers; a test runs the page against them.

export const RATING_PREFIX = "ulm-rating:";
/** What came of sending, kept until the person has read it. */
export const NEWS_PREFIX = "ulm-rating-news:";
export const MAX_WAITING = 200;
export const KEEP_DAYS = 30;
export const PER_SEND = 50;
/** A browser clock may step a little between the press and the sending; the download's own time is the server's. */
export const CLOCK_SLACK_SECONDS = 300;

/** One press of a rating button without internet. No question and no answer text. */
export interface KeptRating {
  v: 1;
  /** Made at the press: the database saves it once. */
  id: string;
  card: string;
  rating: 1 | 2 | 3 | 4;
  /** The browser's clock at the press, in milliseconds. */
  at: number;
  elapsed: number;
  /** Whose download it was practised in: only this person's session may save it. */
  owner: string;
  downloadedAt: string;
}

/** What is sent: how long AGO it was practised, so that a browser clock that is wrong by hours does not matter. */
export interface SentRating {
  id: string;
  card: string;
  rating: number;
  ago: number;
  elapsed: number;
  downloadedAt: string;
}

export const OUTCOMES = ["saved", "already", "reviewed_since", "gone", "paused", "too_old", "bad_time"] as const;
/** Final: the rating leaves the device whichever of these it is. */
export type Outcome = (typeof OUTCOMES)[number];

export type News = Partial<Record<Exclude<Outcome, "already">, number>>;

const ratings = (n: number) => `${n} ${n === 1 ? "rating" : "ratings"}`;

/** What happened, in words; every line true on its own. "already" counts as saved: it is. */
export function newsWords(news: News): string[] {
  const line = (n: number | undefined, words: (n: number) => string) => (n ? [words(n)] : []);
  return [
    ...line(news.saved, (n) => `${ratings(n)} from your offline practice ${n === 1 ? "is" : "are"} saved, counted on the day you practised.`),
    ...line(news.reviewed_since, (n) => `${ratings(n)} not counted: you reviewed ${n === 1 ? "that card" : "those cards"} after practising offline, and the later review stands.`),
    ...line(news.paused, (n) => `${ratings(n)} not saved: ${n === 1 ? "that card is" : "those cards are"} paused.`),
    ...line(news.gone, (n) => `${ratings(n)} not saved: ${n === 1 ? "that card is" : "those cards are"} deleted or in a book in the bin.`),
    ...line(news.too_old, (n) => `${ratings(n)} not saved: practised more than ${KEEP_DAYS} days ago.`),
    ...line(news.bad_time, (n) => `${ratings(n)} not saved: this device's clock changed, so the time of the practice can't be trusted.`),
  ];
}

export function readRating(text: string | null): KeptRating | null {
  if (!text) return null;
  try {
    const r = JSON.parse(text) as Partial<KeptRating> | null;
    if (!r || r.v !== 1 || typeof r.id !== "string" || typeof r.card !== "string" || typeof r.owner !== "string" || typeof r.downloadedAt !== "string") return null;
    if (typeof r.at !== "number" || !Number.isFinite(r.at) || typeof r.elapsed !== "number" || ![1, 2, 3, 4].includes(r.rating as number)) return null;
    return r as KeptRating;
  } catch {
    return null;
  }
}
