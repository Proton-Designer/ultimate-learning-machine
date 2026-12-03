// @vitest-environment node
import { describe, expect, it } from "vitest";
import { extractTextDocument } from "@/lib/self-mastery/ingestion/documents";
import { textFileName } from "../rules";
import { markTranscriptTimes, passageTime, placeInTranscript } from "../timestamps";
import { captionTrack, clock, transcriptFrom, videoIdOf, videoTitle } from "../youtube";

describe("YouTube's page and caption file", () => {
  it("knows a link to one video", () => {
    for (const link of ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=2", "https://youtu.be/dQw4w9WgXcQ", "https://m.youtube.com/shorts/dQw4w9WgXcQ", "https://youtube.com/live/dQw4w9WgXcQ"]) expect(videoIdOf(new URL(link)), link).toBe("dQw4w9WgXcQ");
    for (const link of ["https://www.youtube.com/", "https://www.youtube.com/watch?v=short", "https://evil.example/watch?v=dQw4w9WgXcQ", "https://youtu.be/"]) expect(videoIdOf(new URL(link)), link).toBeNull();
  });

  it("takes English written by a person before English made by YouTube", () => {
    const track = (lang: string, extra = "") => `{"baseUrl":"https://www.youtube.com/api/timedtext?l=${lang}${extra ? "a" : ""}","languageCode":"${lang}"${extra},"name":{"simpleText":"a ] } name"}}`;
    const page = (...t: string[]) => `x "captionTracks":[${t.join(",")}],"other":[1]`;
    expect(captionTrack(page(track("de"), track("en", ',"kind":"asr"'), track("en")))).toBe("https://www.youtube.com/api/timedtext?l=en");
    expect(captionTrack(page(track("de"), track("en", ',"kind":"asr"')))).toBe("https://www.youtube.com/api/timedtext?l=ena");
    expect(captionTrack(page(track("de")))).toBe("https://www.youtube.com/api/timedtext?l=de");
    expect(captionTrack("no tracks here")).toBeNull();
    expect(captionTrack('"captionTracks":[{"baseUrl":')).toBeNull();
    expect(videoTitle("<title>Tom &amp; Ann - YouTube</title>")).toBe("Tom & Ann");
  });

  it("reads both shapes of the caption file into paragraphs of about a minute, each with its time", () => {
    const old = '<transcript><text start="0" dur="2">it&amp;#39;s here</text><text start="20.5" dur="2">and\nthere</text><text start="3725" dur="2">later</text></transcript>';
    expect(transcriptFrom(old)).toBe("[0:00] it's here and there\n\n[1:02:05] later");
    expect(transcriptFrom('<timedtext><body><p t="61000" d="100"><s>one </s><s t="5">two</s></p><p t="62000" d="1"></p></body></timedtext>')).toBe("[1:01] one two");
    expect(transcriptFrom("<transcript></transcript>")).toBeNull();
    expect([clock(0), clock(75.9), clock(3600)]).toEqual(["0:00", "1:15", "1:00:00"]);
  });

  it("makes a file name from a title", () => {
    expect(textFileName("Notes: a / b?")).toBe("Notes a b.txt");
    expect(textFileName("???")).toBe("text.txt");
  });
});

const SAID = Array.from({ length: 30 }, (_, i) => `sentence number ${i} of the made-up talk goes on for a while`);

describe("times in a transcript", () => {
  it("lines that begin with times are written as [time] paragraphs, no word dropped", () => {
    expect(markTranscriptTimes("0:00 hello there\nand more\n(0:30) - next part\n[00:01:10.500]\nlast words")).toBe("[0:00] hello there\nand more\n\n[0:30] next part\n\n[00:01:10]\nlast words");
  });

  it("other text is left exactly as it was", () => {
    for (const text of ["We met at 9:30 and left.\nNothing else.", "9:00 stand up\n10:30 review\nfree afternoon", "10:00 b\n9:00 a\n11:00 c", ""]) expect(markTranscriptTimes(text)).toBe(text);
  });

  it("the place of a quote is the last time before it, and only in a passage with times", () => {
    const passage = "[0:00] alpha beta\n\n[1:00] gamma delta\nepsilon\n\n[2:00] zeta";
    expect(placeInTranscript(passage, "delta epsilon")).toBe("1:00");
    expect(placeInTranscript(passage, "[2:00] zeta")).toBe("2:00");
    expect(placeInTranscript(passage, "not there")).toBeNull();
    expect(placeInTranscript("intro words [0:30] a [0:40] b", "intro words")).toBeNull();
    expect(placeInTranscript("one time only [0:30] alpha", "alpha")).toBeNull();
    expect(placeInTranscript("we met at 9:00 and 10:00 and 11:00 alpha", "alpha")).toBeNull();
    expect(placeInTranscript("[9:00] x [1:00] alpha", "alpha")).toBeNull();
  });

  it("the times survive the way a text file is turned into passages", () => {
    const pasted = SAID.map((s, i) => `${Math.floor(i / 2)}:${i % 2 ? "30" : "00"} ${s}`).join("\n");
    const { pages } = extractTextDocument(new TextEncoder().encode(markTranscriptTimes(pasted)), "txt");
    const holding = pages.find((p) => p.text.includes("sentence number 7 of"))!;
    expect(placeInTranscript(holding.text, "sentence number 7 of the made-up talk")).toBe("3:30");
  });
});

describe("where a passage of a transcript is", () => {
  const passage = "[2:05] spacing helps\n\n[3:40] come back later";
  it("'from' its first time when it begins with one, 'around' when words come before it", () => {
    expect(passageTime(passage)).toBe("from 2:05");
    expect(passageTime(`and so on. ${passage}`)).toBe("around 2:05");
  });
  it("no time for text that is not a transcript, or when the part used holds none", () => {
    expect(passageTime("We met at [10:30] sharp.")).toBeNull();
    expect(passageTime("[3:40] later [2:05] earlier")).toBeNull();
    expect(passageTime(`${"words ".repeat(20)}${passage}`, "words words")).toBeNull();
  });
});
