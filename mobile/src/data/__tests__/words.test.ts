// The phone says what the web says: every repeated sentence is looked for in the web file it came from.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import * as W from "../words";

vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({}));

const web = (file: string) =>
  readFileSync(resolve(__dirname, "../../../..", file), "utf8")
    .replace(/&apos;|&rsquo;/g, "'")
    .replace(/&ldquo;/g, "“")
    .replace(/&rdquo;/g, "”")
    .replace(/\\u2019/g, "’")
    .replace(/\\"/g, '"');
const flat = (s: string) => s.replace(/’/g, "'");

const SESSION = "components/self-mastery/session/retrieval-session-overlay.tsx";
const FEED = "components/feed/feed-screen.tsx";
const FIXED: [string, string[]][] = [
  [SESSION, [W.LOAD_FAILED, W.DRILL_LOAD_FAILED, W.ANSWERED_ELSEWHERE, W.REVEAL_FAILED, W.GRADE_FAILED, W.SUMMARY_FAILED, W.NOT_SENT, W.ANSWER_PLACEHOLDER, W.OWN_WORDS_PROMPT, W.OWN_WORDS_PLACEHOLDER]],
  [FEED, [W.RANKINGS_FAILED, W.FOUNDATIONS_FAILED, W.FEED_EMPTY_TITLE, W.FEED_EMPTY, W.CHOICES_FAILED, W.NO_CHOICES, W.THINK_FIRST, W.FEED_PLACEHOLDER, W.FEED_REVEAL_FAILED, W.FEED_REVEAL_TIMEOUT, W.FEED_REVEAL_UNREACHABLE, W.NOTHING_SAVED_SIGNED_OUT, W.FEED_SAVED, W.FEED_NOT_SAVED, W.FEED_UNSURE]],
  ["components/self-mastery/confidence-step.tsx", [W.SAY_FIRST]],
  ["components/self-mastery/streak-card.tsx", [W.STREAK_FAILED]],
  ["components/self-mastery/xp-card.tsx", [W.XP_FAILED, W.XP_NOT]],
  ["components/self-mastery/goal-points.tsx", [W.GOAL_POINTS_FAILED, W.GOAL_POINTS_NONE]],
  ["components/self-mastery/calibration-card.tsx", [W.COMPARE_FAILED, W.SURE_FAILED, W.SURE_NONE, W.SURE_ABOUT, W.TOO_FEW_SURE]],
  ["components/self-mastery/weak-spots-view.tsx", [W.WEAK_FAILED, W.WAITING_WORDS, W.WEAK_NONE]],
  ["components/promotions/verdict-card.tsx", [W.CHECK_INS_FAILED, W.DID_IT_WORK, W.FINAL_ANSWERS, W.WHAT_HAPPENED, W.NEEDS_REASON, W.ADOPTED, W.STILL_TESTING, W.DIDNT_STICK, W.SAVE_DIDNT_STICK, W.VERDICT_FAILED]],
  ["components/promotions/promote-lesson-sheet.tsx", [W.TRY_THIS, W.TRYING, W.IF_THIS, W.CUE_PLACEHOLDER, W.ACTION_PLACEHOLDER, W.BOOK_WORDING, W.YOUR_PLAN, W.WRITE_BOTH, W.SHORTEN, W.NOT_NOW, W.SAVING, W.START_TRYING, W.PROMOTE_FAILED]],
  [SESSION, [W.FEEDBACK_QUEUED, W.AGENT_NOTES_TITLE]],
  ["components/feed/use-auto-advance.ts", [W.SAY_QUOTE, W.SAY_EXAMPLE, W.AUTO_WORDS.paused!, W.AUTO_WORDS.question!, W.AUTO_WORDS.end!]],
];

describe("words repeated from the web", () => {
  it.each(FIXED)("%s still says them", (file, sentences) => {
    const source = flat(web(file));
    for (const sentence of sentences) expect(source, sentence).toContain(flat(sentence));
  });
  it("the rating labels and feed hints are the web's", () => {
    expect(web(SESSION)).toContain('{ 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" }');
    for (const r of W.FEED_RATINGS) expect(web(FEED)).toContain(`label: "${r.label}", hint: "${r.hint}"`);
  });
});

describe("the session card", () => {
  const base = { dueCount: 0, newCount: 0, sessionDueCount: 0, sessionNewCount: 0, newAllowanceSpent: false, estimatedMinutes: 6, hasBooks: true };
  it("says what a session takes and what is left waiting", () => {
    expect(W.sessionCardWords({ ...base, dueCount: 34, newCount: 14, sessionDueCount: 34, sessionNewCount: 5 })).toEqual({ label: "34 due + 5 new, ~6 min", waiting: "9 more waiting", overLimit: null, canStart: true });
    expect(W.sessionCardWords({ ...base, dueCount: 1, sessionDueCount: 1 }).label).toBe("1 card due, ~6 min");
  });
  it("offers no start when the day's new cards are used up, and says why", () => {
    const w = W.sessionCardWords({ ...base, newCount: 3, newAllowanceSpent: true });
    expect(w.label).toBe("Cards done for today");
    expect(w.canStart).toBe(false);
    expect(w.overLimit).toContain("3 new cards are waiting");
  });
});

describe("where the feed rests", () => {
  it("at every card's top, and in steps through a card taller than the screen to its end", () => {
    expect(W.feedStops([500, 700, 500], 500)).toEqual([0, 500, 580, 660, 700, 1200]);
    expect(W.cardAt([500, 700, 500], 250)).toBe(0);
    expect(W.cardAt([500, 700, 500], 1100)).toBe(1);
    expect(W.cardAt([500, 700, 500], 5000)).toBe(2);
  });
});
