// "Track which features we actually opened" (the feature list's "How to test"). A fixed list: no address, title or content is ever kept. Pure.

export const FEATURES = {
  home: "Home",
  library: "Library",
  book: "A book's page",
  reader: "Reader",
  speed_test: "Reading speed test",
  review: "Review",
  weak_spots: "Weak spots",
  feed: "Feed",
  ask: "Ask your library",
  concept_map: "Concept map",
  two_authors: "Two authors",
  stories: "Stories",
  shared_library: "Shared library",
  book_test: "A book's final test",
  recall: "Write what you remember",
  podcast: "Podcast",
  settings: "Settings",
} as const;

export type Feature = keyof typeof FEATURES;

export const isFeature = (value: unknown): value is Feature => typeof value === "string" && Object.prototype.hasOwnProperty.call(FEATURES, value);

const PAGES: [RegExp, Feature][] = [
  [/^\/home$/, "home"],
  [/^\/library$/, "library"],
  [/^\/library\/ask$/, "ask"],
  [/^\/library\/concepts$/, "concept_map"],
  [/^\/library\/concepts\/two-authors$/, "two_authors"],
  [/^\/library\/stories$/, "stories"],
  [/^\/library\/shared$/, "shared_library"],
  [/^\/library\/[0-9a-f-]{36}$/i, "book"],
  [/^\/library\/[0-9a-f-]{36}\/test$/i, "book_test"],
  [/^\/library\/[0-9a-f-]{36}\/recall$/i, "recall"],
  [/^\/library\/[0-9a-f-]{36}\/podcast$/i, "podcast"],
  [/^\/read\/speed-test$/, "speed_test"],
  [/^\/read\/[0-9a-f-]{36}$/i, "reader"],
  [/^\/review$/, "review"],
  [/^\/review\/weak-spots$/, "weak_spots"],
  [/^\/feed$/, "feed"],
  [/^\/settings$/, "settings"],
];

/** The feature a page belongs to, or null for a page that isn't counted (the password page, a page that doesn't exist). */
export function featureOf(path: string): Feature | null {
  return PAGES.find(([pattern]) => pattern.test(path.length > 1 ? path.replace(/\/$/, "") : path))?.[1] ?? null;
}
