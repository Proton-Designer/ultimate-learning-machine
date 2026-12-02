import { describe, expect, it } from "vitest";
import { emailSchema, formString, newPasswordSchema, signInPasswordSchema } from "../validation";

describe("emailSchema", () => {
  it("trims and lowercases a valid address", () => {
    expect(emailSchema.parse("  Reader@Example.COM ")).toBe("reader@example.com");
  });
  it.each(["", "no-at-sign", "a@", "@b.com", "a b@c.com"])("rejects %j", (v) => {
    expect(emailSchema.safeParse(v).success).toBe(false);
  });
  it("rejects an address longer than 254 characters", () => {
    expect(emailSchema.safeParse(`${"a".repeat(250)}@x.com`).success).toBe(false);
  });
});

describe("newPasswordSchema", () => {
  it("accepts 8 characters and rejects 7", () => {
    expect(newPasswordSchema.safeParse("abcdefgh").success).toBe(true);
    expect(newPasswordSchema.safeParse("abcdefg").success).toBe(false);
  });
  it("counts bytes, not characters: 72 bytes pass, 73 fail", () => {
    expect(newPasswordSchema.safeParse("a".repeat(72)).success).toBe(true);
    expect(newPasswordSchema.safeParse("a".repeat(73)).success).toBe(false);
    expect(newPasswordSchema.safeParse("é".repeat(37)).success).toBe(false); // 74 bytes
  });
});

describe("signInPasswordSchema", () => {
  it("only needs something to check", () => {
    expect(signInPasswordSchema.safeParse("x").success).toBe(true);
    expect(signInPasswordSchema.safeParse("").success).toBe(false);
  });
});

describe("formString", () => {
  it("returns text fields and an empty string for missing or file values", () => {
    const fd = new FormData();
    fd.set("a", "hello");
    fd.set("f", new Blob(["x"]), "x.txt");
    expect(formString(fd, "a")).toBe("hello");
    expect(formString(fd, "missing")).toBe("");
    expect(formString(fd, "f")).toBe("");
  });
});
