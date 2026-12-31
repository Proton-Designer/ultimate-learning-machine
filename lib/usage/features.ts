// "Track which features we actually opened" (the feature list's "How to test"). A fixed list: no address, title or content is ever kept. Pure.

export const FEATURES = {
  home: "Home",
  library: "Library",
  book: "A book's page",
  reader: "Reader",
  speed_test: "Reading speed test",
  review: "Review",
  weak_spots: "Weak spots",
  training: "Training",
  feed: "Feed",
  ask: "Ask your library",
  concept_map: "Concept map",
  two_authors: "Two authors",
  stories: "Stories",
  shared_library: "Shared library",
  book_test: "A book's final test",
  recall: "Write what you remember",
  podcast: "Podcast",
  palaces: "Memory palaces",
  palace_new: "New palace",
  palace: "A palace",
  palace_walk: "Walking or recalling a palace",
  route_new: "New route",
  route: "A route",
  route_record: "Recording a walk",
  house_tour: "Touring the ULM House",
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
  [/^\/library\/palaces$/, "palaces"],
  [/^\/library\/palaces\/new$/, "palace_new"],
  [/^\/library\/palaces\/[0-9a-f-]{36}$/i, "palace"],
  [/^\/library\/palaces\/[0-9a-f-]{36}\/walk$/i, "palace_walk"],
  [/^\/library\/palaces\/routes\/new$/, "route_new"],
  [/^\/library\/palaces\/routes\/record$/, "route_record"],
  [/^\/library\/palaces\/routes\/[0-9a-f-]{36}$/i, "route"],
  [/^\/library\/palaces\/house\/tour$/, "house_tour"],
  [/^\/read\/speed-test$/, "speed_test"],
  [/^\/read\/[0-9a-f-]{36}$/i, "reader"],
  [/^\/review$/, "review"],
  [/^\/review\/weak-spots$/, "weak_spots"],
  [/^\/review\/training$/, "training"],
  [/^\/feed$/, "feed"],
  [/^\/settings$/, "settings"],
];

/** The feature a page belongs to, or null for a page that isn't counted (the password page, a page that doesn't exist). */
export function featureOf(path: string): Feature | null {
  return PAGES.find(([pattern]) => pattern.test(path.length > 1 ? path.replace(/\/$/, "") : path))?.[1] ?? null;
}
