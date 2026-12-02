import { describe, expect, it } from "vitest";
import { redactKey } from "../redact-key";

describe("redactKey", () => {
  const KEY = "sk-the-users-own-real-key-12345";

  it("removes the exact key wherever it appears", () => {
    expect(redactKey(`bad key ${KEY} and again ${KEY}`, KEY)).toBe("bad key [key] and again [key]");
  });

  it("removes a masked echo that still looks like a key", () => {
    expect(redactKey("Incorrect API key provided: sk-proj-abc****wxyz.", KEY)).not.toMatch(/sk-proj/);
    expect(redactKey("key AIzaSyA1234567890abcdef was refused", KEY)).not.toMatch(/AIza/);
  });

  it("the EXACT key is removed even when it does not look like any known key shape (symbols the shape pattern stops at, or a provider with no known prefix)", () => {
    for (const odd of ["k/9+Zx=Qw3rTy7Uio1pLm5Nb8", "qwerty/asdf+zxcv=1234567890ab", "abcdEFGH12345678/ijkl+MNOP=", "plain-key-with-no-known-prefix-98765"]) {
      const out = redactKey(`provider said: invalid key ${odd} (tail ${odd.slice(-8)})`, odd);
      expect(out, `the key ${odd} survived`).not.toContain(odd);
      expect(out).toContain("[key]");
    }
  });

  it("the exact key is removed when it sits inside other text, in either capitalisation of the surrounding words", () => {
    const key = "Zm9vYmFy/baz+qux=Zm9vYmFyYmF6";
    expect(redactKey(`x${key}y`, key)).toBe("x[key]y");
  });

  it("leaves an ordinary message alone", () => {
    expect(redactKey("The provider is rate limiting you. Try again later.", KEY)).toBe("The provider is rate limiting you. Try again later.");
  });

  it("does not mangle the message when the key is empty or tiny", () => {
    expect(redactKey("hello", "")).toBe("hello");
    expect(redactKey("a b c", "b")).toBe("a b c");
  });
});
