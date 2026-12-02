import { describe, expect, it } from "vitest";
import { ID_MAX_CHARS, NOTE_IDS_MAX, idInput, idListInput, textInput } from "../action-input";

describe("textInput", () => {
  it("trims, and cuts to the limit", () => {
    expect(textInput("  hello  ", 100)).toBe("hello");
    expect(textInput("a".repeat(50), 10)).toBe("a".repeat(10));
  });
  it("anything that is not text reads as empty", () => {
    for (const bad of [1, true, null, undefined, {}, [], ["a"], () => "a", Symbol("s")]) expect(textInput(bad, 10)).toBe("");
  });
});

describe("idInput", () => {
  it("a non-empty text of at most the limit is an id", () => {
    expect(idInput("abc")).toBe("abc");
    expect(idInput("a".repeat(ID_MAX_CHARS))).toBe("a".repeat(ID_MAX_CHARS));
  });
  it("empty, too long and non-text values are not ids", () => {
    for (const bad of ["", "a".repeat(ID_MAX_CHARS + 1), 5, null, undefined, {}, ["a"]]) expect(idInput(bad)).toBeNull();
  });
});

describe("idListInput", () => {
  it("not a list is empty; non-ids are dropped; at most NOTE_IDS_MAX are kept, in order", () => {
    expect(idListInput("a")).toEqual([]);
    expect(idListInput(null)).toEqual([]);
    expect(idListInput(["a", 1, "", null, "b"])).toEqual(["a", "b"]);
    const many = Array.from({ length: NOTE_IDS_MAX + 5 }, (_, i) => `n${i}`);
    expect(idListInput(many)).toEqual(many.slice(0, NOTE_IDS_MAX));
  });
});
