/**
 * A plan to try a lesson, as two short parts ("If ... happens", "I'll ...") saved as ONE sentence. Pure. Plans saved before there were two parts are just
 * their sentence, and nothing reads them apart again.
 */
import { storable } from "@/lib/self-mastery/storable-text";

export const CUE_MAX_CHARS = 300;
export const ACTION_MAX_CHARS = 700;
/** A raw field longer than this is not even looked into (a 10 MB value costs nothing): it is too long, whatever it holds. */
export const RAW_PART_MAX_CHARS = 5_000;

const oneLine = (text: string) => storable(text).replace(/\s+/g, " ").trim();
/** The "when" part without the words the form already says. */
export const cuePart = (text: string) => oneLine(text).replace(/^(if|when)\b\s*/i, "").replace(/[\s,;:.!?…]+$/, "");
/** The "I'll" part without the words the form already says. */
export const actionPart = (text: string) => oneLine(text).replace(/^(then\b[\s,]*)?(i['’]ll|i will)\b\s*/i, "").replace(/[\s,;:]+$/, "");

/**
 * By how many characters a part is too long; 0: it fits. The screen and the server both ask THIS, of the part as it will be saved (not of what was typed),
 * and a part that is too long is refused: no plan is ever shortened on its way to being saved.
 */
function over(text: string, part: (t: string) => string, max: number): number {
  if (text.length > RAW_PART_MAX_CHARS) return text.length - max;
  return Math.max(0, part(text).length - max);
}
export const cueOver = (text: string) => over(text, cuePart, CUE_MAX_CHARS);
export const actionOver = (text: string) => over(text, actionPart, ACTION_MAX_CHARS);

/** "If <cue>, I'll <action>." or "" while one of the two is missing. The person's own capitals stay. */
export function planSentence(cue: string, action: string): string {
  const when = cuePart(cue);
  const what = actionPart(action);
  if (!when || !what) return "";
  return `If ${when}, I'll ${what}${/[.!?…]["”'’)]*$/.test(what) ? "" : "."}`;
}

/** A first letter that is only a capital because it began a sentence ("Write", "A walk"), not "I" or "AI". */
const lowerStart = (text: string) => (/^[A-Z](?=[a-z]| )/.test(text) && !/^I\b/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text);

/** The two parts as far as the book's own wording gives them: "If/When X, Y" splits at the first comma; anything else is what to do, the "when" left to the person. */
export function fromBookAction(actionTemplate: string): { cue: string; action: string } {
  const text = oneLine(actionTemplate);
  const found = /^(?:if|when)\s+([^,.!?]+),\s*(.+)$/i.exec(text);
  const cue = found ? cuePart(found[1]!) : "";
  const action = found ? actionPart(found[2]!.replace(/^then\b[\s,]*/i, "")) : actionPart(text);
  return { cue, action: lowerStart(action) };
}
