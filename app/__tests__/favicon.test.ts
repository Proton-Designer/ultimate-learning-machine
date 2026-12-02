import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const file = path.resolve(__dirname, "../favicon.ico");

describe("the favicon (P1)", () => {
  it("exists where Next serves /favicon.ico from, so a fresh browser does not get a 404", () => {
    expect(existsSync(file)).toBe(true);
  });

  it("is a real icon file: ICO header, at least one image, each a PNG, and small", () => {
    const b = readFileSync(file);
    expect(b.readUInt16LE(0)).toBe(0); // reserved
    expect(b.readUInt16LE(2)).toBe(1); // type: icon
    const count = b.readUInt16LE(4);
    expect(count).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < count; i++) {
      const size = b.readUInt32LE(6 + i * 16 + 8);
      const offset = b.readUInt32LE(6 + i * 16 + 12);
      expect(offset + size).toBeLessThanOrEqual(b.length);
      expect(b.subarray(offset, offset + 8).toString("hex")).toBe("89504e470d0a1a0a"); // PNG signature
    }
    expect(statSync(file).size).toBeLessThan(20_000);
  });
});
