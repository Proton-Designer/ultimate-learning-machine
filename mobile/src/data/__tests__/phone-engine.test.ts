// What the phone's engine and build step need that Node and the web don't.
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { sentencePieces } from "@/shims/segmenter";

const { forPhone } = createRequire(import.meta.url)("../../../shared/transformer.js") as { forPhone: (file: string, src: string) => string };
const MOBILE = path.resolve(__dirname, "../../..");

describe("sentence pieces", () => {
  const real = new Intl.Segmenter("en", { granularity: "sentence" });
  it.each([
    "One. Two! Three? Four",
    "He said “stop.” Then left.  Two spaces.",
    "Use a cue, e.g. a note. It costs 3.5 minutes… Try it!\nNext line\n\nLast.",
    "(See the end.) Then act?! Yes.",
    "",
    "no ending",
  ])("cuts %j like the real segmenter", (text) => {
    expect(sentencePieces(text)).toEqual([...real.segment(text)].map((s) => s.segment));
  });
});

describe("the web's server lines", () => {
  const src = '"use server";\n\nimport "server-only";\nimport { a } from "./a";\n';
  it("are taken out of a web file, keeping the line numbers", () => {
    expect(forPhone(path.join(MOBILE, "../lib/x.ts"), src)).toBe('\n\n\nimport { a } from "./a";\n');
  });
  it("stay in a phone file, so Expo still checks it", () => {
    expect(forPhone(path.join(MOBILE, "src/x.ts"), src)).toBe(src);
  });
});
