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

  it("leaves an ordinary message alone", () => {
    expect(redactKey("The provider is rate limiting you. Try again later.", KEY)).toBe("The provider is rate limiting you. Try again later.");
  });

  it("does not mangle the message when the key is empty or tiny", () => {
    expect(redactKey("hello", "")).toBe("hello");
    expect(redactKey("a b c", "b")).toBe("a b c");
  });
});
