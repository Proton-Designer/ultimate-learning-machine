// Where an added text came from, and what the library calls it.
import { describe, expect, it } from "vitest";
import { contentTypeLabel } from "../../types";
import { PODCAST_MARK, originColumns } from "../origin";

describe("what is kept about where a text came from", () => {
  it("a paste, a page, a video and a podcast, each with values the database already allows", () => {
    expect(originColumns({ from: "paste" })).toEqual({ reader_source: "paste" });
    expect(originColumns({ from: "article", link: " https://example.com/essay?id=2 " })).toEqual({ reader_source: "url", reader_source_url: "https://example.com/essay?id=2" });
    expect(originColumns({ from: "captions", link: "https://youtu.be/dQw4w9WgXcQ" })).toEqual({ reader_source: "url", reader_source_url: "https://youtu.be/dQw4w9WgXcQ" });
  });
  it("a podcast's feed address is not kept (it can hold a private token)", () => {
    expect(originColumns({ from: "podcast", link: "https://feeds.example.com/rss?auth=secret" })).toEqual({ reader_source: "url", reader_source_url: PODCAST_MARK });
  });
  it("a name or password in a link is not kept", () => {
    expect(originColumns({ from: "article", link: "https://me:pw@example.com/x" })).toEqual({ reader_source: "url", reader_source_url: "https://example.com/x" });
  });
  it("anything else is left a text file", () => {
    for (const bad of [undefined, null, "paste", {}, { from: "pdf" }, { from: "article" }, { from: "article", link: "javascript:alert(1)" }, { from: "article", link: "http://example.com" }, { from: "article", link: "not a link" }, { from: "article", link: `https://example.com/${"x".repeat(3000)}` }, { from: "article", link: 5 }]) expect(originColumns(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe("what the library calls it", () => {
  it.each([
    ["paste", null, "Pasted text"],
    ["url", "https://teachingamericanhistory.org/document/the-way-to-wealth/", "Web page"],
    ["url", null, "Web page"],
    ["url", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "YouTube"],
    ["url", "https://youtu.be/dQw4w9WgXcQ", "YouTube"],
    ["url", "https://notyoutube.com/watch", "Web page"],
    ["url", PODCAST_MARK, "Podcast"],
    ["text", null, "Text file"],
    ["pdf", null, "PDF"],
    ["epub", null, "EPUB"],
  ])("%s %s: %s", (source, url, label) => {
    expect(contentTypeLabel(source, true, url)).toBe(label);
  });
});
