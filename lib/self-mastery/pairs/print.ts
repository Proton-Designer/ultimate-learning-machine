import "server-only";
import { createHash } from "node:crypto";
import { MAX_LESSON_FIELD_CHARS } from "@/lib/self-mastery/own-context/example";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";
import type { Side } from "./rules";

/** What is sent about one idea, and its fingerprint. Server side: the screen needs neither. */
/** What is sent about one idea. */
export function sideOf(l: { bookTitle: string; title: string; idea: string | null; why: string | null; quote: string }): Side {
  const cut = (text: string | null) => cutWhole(storable(text ?? ""), MAX_LESSON_FIELD_CHARS);
  return { book: cut(l.bookTitle), title: cut(l.title), idea: cut(l.idea), why: cut(l.why), quote: cut(l.quote) };
}

/** The fingerprint of what was sent about one idea: a saved answer stands only while it is the same. */
export const printOf = (side: Side) => createHash("sha256").update(JSON.stringify([side.book, side.title, side.idea, side.why, side.quote])).digest("hex");
