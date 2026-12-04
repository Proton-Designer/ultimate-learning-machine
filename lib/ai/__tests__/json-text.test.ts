// @vitest-environment node
import { describe, expect, it } from "vitest";
import { replyJson } from "../json-text";

const OBJECT = '{"a":"one","list":[1,2]}';
const value = { a: "one", list: [1, 2] };
const read = (reply: string): unknown => {
  try {
    return JSON.parse(replyJson(reply));
  } catch {
    return "unread";
  }
};

/** One table of replies for every place that reads a model's JSON. */
describe("the JSON in a model's reply", () => {
  it.each<[string, string, unknown]>([
    ["plain", OBJECT, value],
    ["in a fence", "```json\n" + OBJECT + "\n```", value],
    ["a fence and a sign-off", "```json\n" + OBJECT + "\n```\nHope this helps!", value],
    ["a lead-in", "Here is the result: " + OBJECT, value],
    ["a lead-in and a fence", "Here you go:\n```JSON\r\n" + OBJECT + "\r\n```", value],
    ["a bare object and a sign-off", OBJECT + "\n\nLet me know if you need more.", value],
    ["a sentence on each side", "Sure.\n" + OBJECT + "\nDone.", value],
    ["a footnote mark before it", "See [1]. " + OBJECT, value],
    ["no JSON", "I can't answer that.", "unread"],
    ["two objects", OBJECT + "\n" + OBJECT, "unread"],
    ["two objects with words", "First " + OBJECT + " then " + OBJECT, "unread"],
    ["a brace in the words before it", "Use {curly} words. " + OBJECT, "unread"],
    ["a brace in the words after it", OBJECT + " (mind the } sign)", "unread"],
    ["cut off", 'Here: {"a":"one","list":[1,', "unread"],
    ["only a list in words", "The numbers are [1, 2] today.", "unread"],
  ])("%s", (_name, reply, expected) => {
    expect(read(reply)).toEqual(expected);
  });
  it("what parsed before is untouched: fence marks inside a text, and a bare list or word", () => {
    const withMarks = JSON.stringify({ a: "write ```code``` like this" });
    expect(replyJson(withMarks)).toBe(withMarks);
    expect(read("[1,2]")).toEqual([1, 2]);
    expect(read('"yes"')).toBe("yes");
  });
});
