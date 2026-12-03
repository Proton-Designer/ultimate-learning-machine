import { cutWhole, storable } from "./storable-text";

/**
 * Values that reach a server action from the browser are NOT trusted to be what their type says: anyone can call an action
 * with anything (a number, an object, null, a 10 MB string). These helpers turn such a value into something safe and bounded
 * BEFORE the action uses it, so a wrong value can neither crash the action nor reach an AI provider or the database at any size.
 */

/** A typed review answer sent to the AI for feedback (the same cap as the queued version). */
export const ANSWER_MAX_CHARS = 2_000;
/** A "teach it back" explanation (the same cap as the in-app evaluation). */
export const EXPLANATION_MAX_CHARS = 4_000;
/** A search text. */
export const SEARCH_MAX_CHARS = 500;
/** An id is a short text (a uuid is 36 characters). */
export const ID_MAX_CHARS = 64;
/** How many feedback notes one call may mark as seen. */
export const NOTE_IDS_MAX = 10;

/** The value as trimmed text of at most `max` characters, fit to be stored (storable-text.ts); anything that is not text reads as "". */
export function textInput(value: unknown, max: number): string {
  return typeof value === "string" ? cutWhole(storable(value).trim(), max) : "";
}

/** The value as an id (non-empty text of at most ID_MAX_CHARS characters), or null for anything else. */
export function idInput(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= ID_MAX_CHARS ? value : null;
}

/** The value as a list of ids: not a list reads as empty; entries that are not ids are dropped; at most NOTE_IDS_MAX are kept. */
export function idListInput(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    const id = idInput(v);
    return id === null ? [] : [id];
  }).slice(0, NOTE_IDS_MAX);
}
