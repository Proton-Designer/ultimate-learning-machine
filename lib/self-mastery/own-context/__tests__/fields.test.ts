import { describe, expect, it } from "vitest";
import { ABOUT_KEYS, ABOUT_LIMITS, EMPTY_ABOUT, cleanAbout, isEmptyAbout } from "../fields";

describe("About you fields", () => {
  it("trims, and keeps the three fields only", () => {
    expect(cleanAbout({ role: "  Owner  ", businesses: "A shop\n", goals: "", extra: "x", user_id: "someone" })).toEqual({ ok: true, about: { role: "Owner", businesses: "A shop", goals: "" } });
  });
  it("refuses anything that is not three strings", () => {
    for (const bad of [null, undefined, "x", {}, { role: "a", businesses: "b" }, { role: 1, businesses: "", goals: "" }, { role: "", businesses: ["x"], goals: "" }]) {
      expect(cleanAbout(bad).ok).toBe(false);
    }
  });
  it("each field has its limit, counted after trimming; the words name the field", () => {
    expect(ABOUT_LIMITS).toEqual({ role: 200, businesses: 1000, goals: 1000 });
    for (const key of ABOUT_KEYS) {
      expect(cleanAbout({ ...EMPTY_ABOUT, [key]: ` ${"a".repeat(ABOUT_LIMITS[key])} ` }).ok).toBe(true);
      const over = cleanAbout({ ...EMPTY_ABOUT, [key]: "a".repeat(ABOUT_LIMITS[key] + 1) });
      expect(over).toMatchObject({ ok: false });
      if (!over.ok) expect(over.message).toMatch(new RegExp(`at most ${ABOUT_LIMITS[key]} characters`));
    }
  });
  it("a null character is dropped (the database refuses it)", () => {
    expect(cleanAbout({ ...EMPTY_ABOUT, role: "a\u0000b" })).toEqual({ ok: true, about: { ...EMPTY_ABOUT, role: "ab" } });
  });
  it("half a character becomes the replacement sign (the database refuses it)", () => {
    expect(cleanAbout({ ...EMPTY_ABOUT, role: "a \ud83d b" })).toEqual({ ok: true, about: { ...EMPTY_ABOUT, role: "a \uFFFD b" } });
  });
  it("empty means all three blank", () => {
    expect(isEmptyAbout({ role: " ", businesses: "\n", goals: "" })).toBe(true);
    expect(isEmptyAbout({ ...EMPTY_ABOUT, goals: "x" })).toBe(false);
  });
});
