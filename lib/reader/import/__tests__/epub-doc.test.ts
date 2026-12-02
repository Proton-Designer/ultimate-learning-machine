import { describe, expect, it } from "vitest";
import { importEpub } from "@/lib/file-reading/epub";
import { makeEpub } from "@/lib/file-reading/__tests__/helpers";
import { buildReaderDoc } from "../build-doc";

// Moved here from the shared file-reading tests: it needs buildReaderDoc, which belongs to the reader.
const ch1 = `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1 id="top">The Start</h1><p>It was a <em>bright</em> day.</p><p>Second paragraph here.</p></body></html>`;
const ch2 = `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Middle</h1><p>Words in the middle.</p><h2 id="late">Late Section</h2><p>Final words arrive.</p></body></html>`;

describe("importEpub into a ReaderDoc", () => {
  it("builds a consistent ReaderDoc; no toc -> heading chapters", () => {
    const r = importEpub(makeEpub({ toc: "none", chapters: [{ file: "c1.xhtml", html: ch1 }, { file: "c2.xhtml", html: ch2 }] }));
    const doc = buildReaderDoc({ title: r.title ?? "x", source: "epub", blocks: r.blocks, chapterStarts: r.chapterStarts });
    expect(doc.chapters.map((c) => c.title)).toEqual(["The Start", "Middle", "Late Section"]);
    expect(doc.wordCount).toBeGreaterThan(10);
  });
});
