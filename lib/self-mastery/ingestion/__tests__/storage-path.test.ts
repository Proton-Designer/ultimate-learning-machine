import { describe, expect, it } from "vitest";
import { isOwnedStoragePath } from "../storage-path";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

describe("isOwnedStoragePath", () => {
  it.each([`${ME}/book.pdf`, `${ME}/a/b/book.epub`, `${ME}/my file (1).pdf`, `${ME}/..hidden.pdf`.replace("..", "x.")])("accepts %s", (p) => {
    expect(isOwnedStoragePath(ME, p)).toBe(true);
  });

  it.each([
    [`${OTHER}/book.pdf`, "another user's folder"],
    [`${ME}`, "the folder itself"],
    [`${ME}/`, "empty file name"],
    [`/${ME}/book.pdf`, "leading slash"],
    [`${ME}/../${OTHER}/book.pdf`, "parent segment escaping to another user"],
    [`${ME}/..`, "parent segment at the end"],
    [`${ME}/./book.pdf`, "current-directory segment"],
    [`${ME}//book.pdf`, "empty segment"],
    [`${ME}/%2e%2e/${OTHER}/book.pdf`, "encoded parent segment"],
    [`${ME}/%2E%2E/${OTHER}/book.pdf`, "encoded parent segment, upper case"],
    [`${ME}%2f..%2f${OTHER}/book.pdf`, "encoded slash"],
    [`${ME}\\..\\${OTHER}\\book.pdf`, "backslashes"],
    [`${ME}/folder\\book.pdf`, "a backslash inside a file name (nothing else wrong with the path)"],
    [`${ME}/book.pdf\\`, "a backslash at the end"],
    [`${ME}/a\\b/c.pdf`, "a backslash in a middle segment"],
    [`${ME}\\book.pdf`, "a backslash straight after the folder"],
    [`${ME}/book\u0000.pdf`, "NUL byte"],
    [`${ME}/book\n.pdf`, "newline"],
    [`${ME}x/book.pdf`, "folder that only starts with the id"],
    [`${ME}/${"a".repeat(1100)}`, "very long"],
    ["", "empty"],
  ])("refuses %j (%s)", (p) => {
    expect(isOwnedStoragePath(ME, p)).toBe(false);
  });

  it("refuses non-string paths and a missing or odd owner id", () => {
    expect(isOwnedStoragePath(ME, null)).toBe(false);
    expect(isOwnedStoragePath(ME, undefined)).toBe(false);
    expect(isOwnedStoragePath(ME, 42)).toBe(false);
    expect(isOwnedStoragePath("", `/x`)).toBe(false);
    expect(isOwnedStoragePath("a/b", `a/b/x.pdf`)).toBe(false);
  });
});
