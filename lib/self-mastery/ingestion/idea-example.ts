// The short example the AI writes with an idea's questions (database file 20261203001800). Pure.
import { storable } from "@/lib/self-mastery/storable-text";
import { passesCardTextSanity, passesLanguageSanity } from "./invariants";

export const MAX_IDEA_EXAMPLE_CHARS = 400;

const plain = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The example in the AI's answer, or null: missing, empty, too long, not finished prose (the checks the questions meet), or only words of the book's own
 * quote (the screen says the example is not quoted from the book). Nothing is cut; without an example the idea is kept as it is.
 */
export function readIdeaExample(raw: unknown, quote: string): string | null {
  if (typeof raw !== "string") return null;
  const text = storable(raw).replace(/\s+/g, " ").trim();
  if (!text || text.length > MAX_IDEA_EXAMPLE_CHARS || !passesLanguageSanity(text) || !passesCardTextSanity(text)) return null;
  const bare = plain(text).replace(/^["' ]+|["'.!? ]+$/g, "");
  return bare && plain(quote).includes(bare) ? null : text;
}
