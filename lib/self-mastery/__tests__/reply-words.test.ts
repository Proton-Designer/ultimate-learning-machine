// @vitest-environment node
// Every place that reads a JSON answer reads it the same with words around it: the person has paid for the request (lib/ai/json-text.ts).
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { readAnswer as readAngle } from "../angles/make";
import { readAnswer as readAsk } from "../ask/ask";
import { readComparison } from "../compare/rules";
import { readAnswers as readMatches, type Pair } from "../concepts/ask";
import { readLinks } from "../foundations/rules";
import { readExample } from "../own-context/example";
import { MIN_LINES, MIN_WORDS, readEpisode } from "../podcast/script";
import { readFeedback } from "../practice/practice";
import { readRanking } from "../ranking/rules";
import { readSuggestions } from "../recall/suggest";
import { readScenarioReply } from "../scenarios";
import { readStory } from "../stories/story";
import { readAnswer as readTwo } from "../two-authors/ask";

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
const lines = Math.max(MIN_LINES, 10);
const idea = { title: "Spacing effect", core_claim: "Spreading study over days beats cramming." };

/** The place, a whole answer for it, and its reader. teach-back is in its own test file (it reads inside the call). */
const PLACES: [string, unknown, (content: string) => unknown][] = [
  ["angles/make", { why: words(150), idea: words(150), example: words(150), use: words(150) }, (c) => readAngle("full", c)],
  ["ask/ask", { claims: [{ text: "A.", from: [1] }] }, (c) => readAsk(c, 3)],
  ["compare/rules", { verdict: "agree", books: [{ n: 1, reason: "one" }, { n: 2, reason: "two" }] }, (c) => readComparison(c, ["x", "y"])],
  ["concepts/ask", { answers: [{ pair: 1, same: true }] }, (c) => readMatches(c, [{ a: { lessonId: "a" }, b: { lessonId: "b" }, closeness: 1 } as unknown as Pair])],
  ["foundations/rules", { ideas: [{ n: 1, builds_on: [] }, { n: 2, builds_on: [1] }] }, (c) => readLinks(c, 2)],
  ["own-context/example", { example: "In your shop, do it on Monday." }, (c) => readExample(c)],
  ["podcast/script", { title: "T", lines: Array.from({ length: lines }, (_, i) => ({ speaker: i % 2 ? "B" : "A", text: words(Math.ceil(MIN_WORDS / lines) + 5) })) }, (c) => readEpisode(c, "Chapter")],
  ["practice/practice", { well: [], missed: [], try: "Ask first." }, (c) => readFeedback(c, [])],
  ["ranking/rules", { ideas: [{ n: 1, group: "core", reason: "base" }] }, (c) => readRanking(c, 1)],
  ["recall/suggest", { ideas: [{ n: 1, group: "missed" }] }, (c) => readSuggestions(c, 1)],
  ["scenarios", { scenario_prompt: "Your new hire must know forty recipes by next month. Which idea applies and what would you do?", answer: "Give them ten minutes on different days." }, (c) => readScenarioReply(c, idea)],
  ["stories/story", { title: "T", story: words(220) }, (c) => readStory(c, "Lesson")],
  ["two-authors/ask", { a: { answer: "Do it slowly.", ideas: ["a1"] }, b: { answer: "Test first.", ideas: ["b1"] }, compare: "Both start small." }, (c) => readTwo(c, 2, 2)],
];

describe("an answer with words around it", () => {
  it.each(PLACES)("%s: a lead-in sentence and a sign-off change nothing", (_place, answer, read) => {
    const plain = read(JSON.stringify(answer));
    expect(plain).not.toBeNull();
    expect(read(`Here is the result:\n${JSON.stringify(answer)}\nHope this helps!`)).toEqual(plain);
    expect(read(`Here is the result:\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``)).toEqual(plain);
  });
  it.each(PLACES)("%s: words with no JSON are still nothing", (_place, _answer, read) => {
    expect(read("I can't help with that.")).toBeNull();
  });
});
