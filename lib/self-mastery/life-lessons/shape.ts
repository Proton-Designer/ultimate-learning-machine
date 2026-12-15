import { z } from "zod";

/**
 * "Lesson from my life": the person tells what happened and what they learned; their own AI writes ONE lesson (the shape of a book's lesson) and three
 * cards (Recall, Why, Scenario). Every life lesson lives in one book of the person's own, "My life lessons", told apart from other books by a mark in
 * books.reader_source_url (the same way a podcast is: sources/origin.ts), so no database change is needed. Pure: the screen and the server both use it.
 */

/** The mark on the person's "My life lessons" book. Not a web address, so "Open original" never shows for it (types.ts safeOriginalUrl). */
export const LIFE_LESSONS_MARK = "ulm:life-lessons";
export const LIFE_LESSONS_TITLE = "My life lessons";

export const STORY_MIN_CHARS = 20;
export const STORY_MAX_CHARS = 4_000;
export const MAX_TITLE_CHARS = 120;
export const MAX_FIELD_CHARS = 600;
/** The database keeps an idea's example to 400 characters (20261203001800). */
export const MAX_EXAMPLE_CHARS = 400;

export const CARD_KINDS = ["free_recall", "why", "application"] as const;
export type LifeCardKind = (typeof CARD_KINDS)[number];
export const CARD_LABEL: Record<LifeCardKind, string> = { free_recall: "Recall", why: "Why", application: "Scenario" };

const text = (max: number) => z.string().trim().min(1).max(max);

export const LifeLessonDraftSchema = z.object({
  title: text(MAX_TITLE_CHARS),
  idea: text(MAX_FIELD_CHARS),
  whyItWorks: text(MAX_FIELD_CHARS),
  howToUse: text(MAX_FIELD_CHARS),
  example: text(MAX_EXAMPLE_CHARS),
  cards: z
    .array(z.object({ kind: z.enum(CARD_KINDS), prompt: text(MAX_FIELD_CHARS), answer: text(MAX_FIELD_CHARS) }))
    .length(3)
    .refine((cards) => CARD_KINDS.every((k) => cards.some((c) => c.kind === k)), "one card of each kind"),
});
export type LifeLessonDraft = z.infer<typeof LifeLessonDraftSchema>;

export type DraftResult = { status: "drafted"; draft: LifeLessonDraft } | { status: "no_key" } | { status: "invalid" | "limit" | "failed"; message: string };
export type SaveResult = { status: "saved"; bookId: string } | { status: "invalid" | "failed"; message: string };

export const NO_KEY_WORDS = "Add an AI key in Settings to turn your story into cards.";
export const TOO_SHORT_WORDS = `Tell a little more: at least ${STORY_MIN_CHARS} characters.`;
export const TOO_LONG_WORDS = `That's more than ${STORY_MAX_CHARS} characters. Shorten it a little.`;
