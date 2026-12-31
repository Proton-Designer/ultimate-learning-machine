// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FILE_TOO_BIG, MAX_FILE_BYTES, NOT_A_TRAINING_FILE, readTrainingFile, TRAINING_MARK } from "../shape";
import { answerText, idFor } from "../store";

const practice = (key = "A-1") => ({ key, title: "Say hello", source: "Handbook A-1", cards: [{ kind: "recall", question: "What first?", answer: ["Say hello."] }] });
const file = (stages: unknown) => JSON.stringify({ title: "Mine", stages });

describe("a training file", () => {
  it("is read, also with a byte order mark", () => {
    expect(readTrainingFile(`\uFEFF${file([{ name: "One", practices: [practice()] }])}`)).toMatchObject({ file: { title: "Mine" } });
  });
  it.each([
    ["not text", 7],
    ["not JSON", "hello"],
    ["no stages", file([])],
    ["the same key twice", file([{ name: "One", practices: [practice(), practice()] }])],
    ["the same stage twice", file([{ name: "One", practices: [practice("a")] }, { name: "One", practices: [practice("b")] }])],
    ["two cards of one kind", file([{ name: "One", practices: [{ ...practice(), cards: [practice().cards[0], practice().cards[0]] }] }])],
    ["an empty answer", file([{ name: "One", practices: [{ ...practice(), cards: [{ kind: "recall", question: "q", answer: [" "] }] }] }])],
  ])("is refused with words: %s", (_, raw) => {
    const got = readTrainingFile(raw);
    expect("message" in got && got.message.startsWith(NOT_A_TRAINING_FILE)).toBe(true);
  });
  it("is refused when it is too big", () => {
    expect(readTrainingFile("x".repeat(MAX_FILE_BYTES + 1))).toEqual({ message: FILE_TOO_BIG });
  });
});

it("a practice's id depends on the book and the key alone, and is a uuid", () => {
  expect(idFor("book", "practice", "A-1")).toBe(idFor("book", "practice", "A-1"));
  expect(idFor("book", "practice", "A-1")).not.toBe(idFor("other", "practice", "A-1"));
  expect(idFor("book", "practice", "A-1")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect([answerText(["One."]), answerText(["One.", "Two."])]).toEqual(["One.", "• One.\n• Two."]);
});

it("the database knows the same mark", () => {
  const sql = readFileSync("supabase/migrations/20261231000100_training_track.sql", "utf8");
  expect(sql.match(/is distinct from '([^']+)'/g)).toEqual([`is distinct from '${TRAINING_MARK}'`, `is distinct from '${TRAINING_MARK}'`]);
  expect(sql).toContain(`b.reader_source_url = '${TRAINING_MARK}'`);
});
