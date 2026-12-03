import { describe, expect, it } from "vitest";
import { cutWhole, storable } from "../storable-text";

describe("AI text the database will take", () => {
  it("drops NULs and turns half a character into the replacement sign; whole text is untouched", () => {
    expect(storable("a\u0000b")).toBe("ab");
    expect(storable("x \ud83d y \ude00 z")).toBe("x � y � z");
    expect(storable("fine 😀 text")).toBe("fine 😀 text");
    // two halves with a NUL between them are one character again, not two broken ones
    expect(storable("\ud83d\u0000\ude00")).toBe("😀");
  });
  it("never cuts a character in two", () => {
    expect(cutWhole("ab😀cd", 3)).toBe("ab");
    expect(cutWhole("ab😀cd", 4)).toBe("ab😀");
    expect(cutWhole("abcd", 3)).toBe("abc");
    expect(cutWhole("ab😀", 4)).toBe("ab😀");
    expect(cutWhole("abc", 10)).toBe("abc");
    expect(cutWhole("😀", 1)).toBe("");
  });
});
