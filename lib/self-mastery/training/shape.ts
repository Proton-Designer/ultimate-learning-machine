import { z } from "zod";

/**
 * A training track: the person's own practices, learned by heart in a session of their own. It lives in ONE book of the person's, told apart by a mark in
 * books.reader_source_url (as "My life lessons" is), so the row rules of books, lessons and cards keep it theirs alone. What is trained comes from a file the
 * person adds on the page; none of it is part of the app. Pure: the screen and the server both use this file.
 */

/** The mark on the training book. The database knows it too (20261231000100): its review queue leaves the book out, and it can't be shared. */
export const TRAINING_MARK = "ulm:training";

/** Practices begun on one day. Each also brings its scenario question on a later day. */
export const NEW_PRACTICES_A_DAY = 5;
/** The most cards in one sitting, about 15 minutes. */
export const MAX_CARDS = 40;
/** A practice counts as solid once each of its cards is expected to hold for this many days. */
export const SOLID_DAYS = 21;

export const MAX_PRACTICES = 400;
/** A server action takes at most 1 MB; the file has to fit in it with room to spare. */
export const MAX_FILE_BYTES = 900_000;

const text = (max: number) => z.string().trim().min(1).max(max);

const CardSchema = z.object({
  kind: z.enum(["recall", "scenario"]),
  question: text(1_000),
  /** The points a good answer makes. */
  answer: z.array(text(600)).min(1).max(8),
});

const PracticeSchema = z.object({
  /** The practice's own name in its source ("ONB-1"). Adding a file again updates the practice with the same key and keeps its progress. */
  key: text(40),
  title: text(120),
  why: text(1_000).optional(),
  /** What to do with it, as a plan starts ("Open the goals part with ..."). Offered in "Use one this week". */
  use: text(600).optional(),
  source: text(200),
  cards: z.array(CardSchema).min(1).max(2).refine((c) => new Set(c.map((x) => x.kind)).size === c.length, "one card of each kind"),
});

export const TrainingFileSchema = z
  .object({ title: text(80), stages: z.array(z.object({ name: text(80), practices: z.array(PracticeSchema).min(1) })).min(1).max(60) })
  .refine((f) => f.stages.reduce((n, s) => n + s.practices.length, 0) <= MAX_PRACTICES, `at most ${MAX_PRACTICES} practices`)
  .refine((f) => {
    const keys = f.stages.flatMap((s) => s.practices.map((p) => p.key));
    return new Set(keys).size === keys.length;
  }, "every key once")
  .refine((f) => new Set(f.stages.map((s) => s.name)).size === f.stages.length, "every stage once");
export type TrainingFile = z.infer<typeof TrainingFileSchema>;

export type ImportResult = { ok: true; practices: number; added: number } | { ok: false; message: string };

export const NOT_A_TRAINING_FILE = "That isn't a training file ULM can read. Nothing was changed.";
export const FILE_TOO_BIG = "That file is too big. Split it and add the parts one after another.";
export const IMPORT_FAILED = "The file couldn't be saved completely. Add it again: what was saved stays, and your progress is kept.";

/** The file as it can be saved, or the words that say why not. */
export function readTrainingFile(raw: unknown): { file: TrainingFile } | { message: string } {
  if (typeof raw !== "string") return { message: NOT_A_TRAINING_FILE };
  if (new TextEncoder().encode(raw).length > MAX_FILE_BYTES) return { message: FILE_TOO_BIG };
  let json: unknown;
  try {
    json = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    return { message: NOT_A_TRAINING_FILE };
  }
  const read = TrainingFileSchema.safeParse(json);
  if (read.success) return { file: read.data };
  const first = read.error.issues[0];
  return { message: first ? `${NOT_A_TRAINING_FILE} (${first.path.join(" > ") || "file"}: ${first.message})` : NOT_A_TRAINING_FILE };
}

export type PracticeState = "new" | "learning" | "solid";
export interface StageProgress {
  name: string;
  practices: number;
  begun: number;
  solid: number;
}
/** One practice offered for "Explain one out loud" or "Use one this week". The answer is not in it: the screen asks for it after the person has tried. */
export interface TodaysPractice {
  lessonId: string;
  cardId: string;
  title: string;
  use: string | null;
}
export interface TrainingPage {
  bookId: string;
  title: string;
  stages: StageProgress[];
  /** Cards a session opened now would hold. */
  ready: number;
  /** Cards answered today. */
  answeredToday: number;
  /** Practices answered today, the shakiest first. */
  today: TodaysPractice[];
}
