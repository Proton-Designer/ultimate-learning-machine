import { describe, expect, it } from "vitest";
import { decodeText } from "../text";

describe("decodeText", () => {
  it("decodes UTF-8 and strips a leading byte-order mark", () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]))).toBe("hi");
    expect(decodeText(new TextEncoder().encode("café"))).toBe("café");
  });

  it("decodes UTF-16 little and big endian when a byte-order mark is present", () => {
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]))).toBe("hi");
    expect(decodeText(new Uint8Array([0xfe, 0xff, 0x00, 0x68, 0x00, 0x69]))).toBe("hi");
  });

  it("falls back to Windows-1252 when the bytes are not valid UTF-8", () => {
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe("café");
  });

  it("returns an empty string for no bytes", () => {
    expect(decodeText(new Uint8Array())).toBe("");
  });
});
