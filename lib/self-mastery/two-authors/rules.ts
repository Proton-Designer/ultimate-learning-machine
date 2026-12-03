// "How would both authors handle this?" (card F14): the limits and the words about what is sent. Pure.

/** The longest problem one question holds. A longer one is refused, never cut. */
export const MAX_PROBLEM_CHARS = 1500;
/**
 * How many ideas of each book are sent at most: the first ones as the book's page lists them (by `lessons.rank`). That is the order ULM put them in when it
 * made the lessons (ingestion/merge.ts picks and orders them), NOT their order in the book.
 */
export const IDEAS_PER_BOOK = 30;
/** A longer field of an idea is sent shortened. */
export const FIELD_CHARS = 300;

export const SENT_WORDS = `Sends your problem and, for each of the two books, its title, its author and up to ${IDEAS_PER_BOOK} of its ideas (if it has more, the first ${IDEAS_PER_BOOK} as that book's page here lists them, which need not be the book's own order): each idea's title, main point and how to use it (long ones shortened).`;
export const OPINION_WORDS = "Your AI wrote this from the ideas taken from each book. These are not the authors' own words, and it can be wrong.";
export const NOT_KEPT_WORDS = "The answer isn't saved: it is gone when you leave this page.";

/** The problem as it is sent: no character that can't be kept, one kind of line end, no blank ends. */
export const asAsked = (text: string) => text.replace(/\u0000/g, "").replace(/\p{Surrogate}/gu, "\uFFFD").replace(/\r\n?/g, "\n").trim();
