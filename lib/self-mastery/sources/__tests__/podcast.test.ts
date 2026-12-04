// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { ReaderImportError } from "@/lib/file-reading/errors";
import type { FetchOptions } from "@/lib/reader/import/url";
import { FEED_FETCH, TRANSCRIPT_FETCH, feedFromLink, transcriptFromLink } from "../from-podcast";
import { PAGE_FETCH } from "../from-link";
import { EPISODES_SHOWN, fromJson, fromTimedLines, isTimed, parseFeed } from "../podcast";
import { NO_TRANSCRIPT_MESSAGE, SHORT_TRANSCRIPT_MESSAGE } from "../rules";

const item = (title: string, extra: string) => `<item><title>${title}</title><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>${extra}</item>`;
const tag = (url: string, type = "text/vtt") => `<podcast:transcript url="${url}" type="${type}" />`;
const feed = (...items: string[]) => `<?xml version="1.0"?><rss version="2.0" xmlns:podcast="x"><channel><title><![CDATA[A made-up & calm show]]></title>${items.join("")}</channel></rss>`;
const SENTENCE = "A made-up shop keeps one list on the wall so that nobody has to remember what comes next.";
const vtt = `WEBVTT\n\n${Array.from({ length: 6 }, (_, i) => `${i + 1}\n00:0${i}:30.000 --> 00:0${i}:40.000 align:start\n<v Ann>${SENTENCE} ${i}</v>`).join("\n\n")}\n`;
const answer = (body: string, contentType: string) => ({ finalUrl: "https://shows.example/x", contentType, bytes: new TextEncoder().encode(body) });

describe("a feed", () => {
  it("lists the episodes with a transcript, with the title, the day and the best kind; the others are only counted", () => {
    const out = parseFeed(feed(item("One &amp; only", tag("https://shows.example/1.txt", "text/plain") + tag("https://shows.example/1.vtt")), item("None", ""), item("Three", tag("https://shows.example/3.srt?a=1&amp;b=2", "application/x-subrip"))))!;
    expect(out).toMatchObject({ title: "A made-up & calm show", total: 3, withTranscript: 2 });
    expect(out.episodes).toEqual([
      { title: "One & only", date: "2026-12-01", transcript: { url: "https://shows.example/1.vtt", type: "vtt" } },
      { title: "Three", date: "2026-12-01", transcript: { url: "https://shows.example/3.srt?a=1&b=2", type: "srt" } },
    ]);
  });
  it("an address that isn't plain https, or a kind ULM can't read, is as if it weren't there", () => {
    for (const t of [tag("http://shows.example/1.vtt"), tag("javascript:alert(1)"), tag("https://u:p@shows.example/1.vtt"), tag("not an address"), tag("https://shows.example/1.pdf", "application/pdf"), tag(`https://shows.example/${"a".repeat(2000)}`)])
      expect(parseFeed(feed(item("T", t)))).toMatchObject({ total: 1, withTranscript: 0, episodes: [] });
  });
  it("letters that grow when made small don't move where a title ends", () => {
    expect(parseFeed(feed(item("\u0130\u0130\u0130 stanbul", tag("https://shows.example/1.vtt"))))!.episodes[0]).toMatchObject({ title: "\u0130\u0130\u0130 stanbul", date: "2026-12-01" });
  });
  it("shows so many, and counts them all", () => {
    const out = parseFeed(feed(...Array.from({ length: EPISODES_SHOWN + 5 }, (_, i) => item(`E${i}`, tag(`https://shows.example/${i}.vtt`)))))!;
    expect([out.episodes.length, out.withTranscript, out.total]).toEqual([EPISODES_SHOWN, EPISODES_SHOWN + 5, EPISODES_SHOWN + 5]);
  });
  it("anything else is not a feed; odd text is read in a moment", () => {
    expect(parseFeed("<html><item></item></html>")).toBeNull();
    expect(parseFeed("")).toBeNull();
    const start = Date.now();
    for (const piece of ["<item ", "<item><title ", "<podcast:transcript ", "<item><title><![CDATA["]) parseFeed(`<rss>${piece.repeat(150_000)}`);
    for (const line of [`WEBVTT${" ".repeat(4_000_000)}x`, `${" ".repeat(4_000_000)}x`, `1${" ".repeat(4_000_000)}x`, "1".repeat(4_000_000)]) isTimed(line);
    expect(Date.now() - start).toBeLessThan(5000);
  });
});

describe("a transcript's words", () => {
  it("WebVTT and SubRip become paragraphs of about a minute, each with its time, without marks", () => {
    const out = fromTimedLines(vtt)!;
    expect(out.split("\n\n")).toHaveLength(6);
    expect(out.startsWith(`[0:30] ${SENTENCE} 0`)).toBe(true);
    expect(out).not.toMatch(/WEBVTT|-->|<v/);
    expect(fromTimedLines("1\r\n01:02:03,500 --> 01:02:05,000\r\nHello &amp; welcome\r\nback\r\n\r\n2\r\n01:02:06,000 --> 01:02:07,000\r\nback again\r\n")).toBe("[1:02:03] Hello & welcome back back again");
    expect(fromTimedLines("no times here")).toBeNull();
  });
  it("a rolling caption's repeated line is kept once", () => {
    expect(fromTimedLines("00:01.000 --> 00:02.000\nsame\n\n00:02.000 --> 00:03.000\nsame\n\n00:03.000 --> 00:04.000\nnew\n")).toBe("[0:01] same new");
  });
  it("the podcast JSON; anything else in it is left out", () => {
    expect(fromJson(JSON.stringify({ segments: [{ startTime: 0, body: "a" }, { startTime: "1", body: "b" }, null, { startTime: 65, body: "c" }] }))).toBe("[0:00] a\n\n[1:05] c");
    for (const bad of ["{}", "[]", "null", "not json", '{"segments":{}}']) expect(fromJson(bad)).toBeNull();
  });
});

describe("each is one request under the rules for a link", () => {
  it("the same limits, with only its own types", () => {
    for (const rules of [FEED_FETCH, TRANSCRIPT_FETCH]) {
      expect([rules.timeoutMs, rules.maxBytes, rules.isUrlAllowed]).toEqual([PAGE_FETCH.timeoutMs, PAGE_FETCH.maxBytes, PAGE_FETCH.isUrlAllowed]);
      expect(rules.isAddressAllowed).toBeUndefined(); // the fetcher's own rule: no private or local address
      for (const t of ["audio/mpeg", "application/octet-stream", "application/pdf", "image/png", ""]) expect(rules.isTypeAllowed!(t), t).toBe(false);
    }
    expect([FEED_FETCH.isTypeAllowed!("application/rss+xml; charset=utf-8"), FEED_FETCH.isTypeAllowed!("text/html")]).toEqual([true, false]);
    expect([TRANSCRIPT_FETCH.isTypeAllowed!("Text/VTT"), TRANSCRIPT_FETCH.isTypeAllowed!("application/rss+xml")]).toEqual([true, false]);
  });
  it("a private or local address is refused by the real request, for the feed and for the transcript", async () => {
    for (const link of ["https://127.0.0.1/", "https://localhost/", "https://[::1]/", "https://169.254.169.254/latest/meta-data/", "https://192.168.1.1/"]) {
      expect(await feedFromLink(link), link).toMatchObject({ ok: false, message: expect.stringContaining("private or local") });
      expect(await transcriptFromLink(link, "t", "s"), link).toEqual({ ok: false, message: NO_TRANSCRIPT_MESSAGE });
    }
  });
  it("what isn't an https address is never asked", async () => {
    const fetch = vi.fn();
    for (const bad of ["http://shows.example/", "ftp://x/", "https://u:p@x/", "no", "", 7, null, `https://x/${"a".repeat(2000)}`]) {
      expect((await feedFromLink(bad, fetch)).ok).toBe(false);
      expect((await transcriptFromLink(bad, "t", "s", fetch)).ok).toBe(false);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it("reads the feed, then the transcript", async () => {
    const asked: [string, FetchOptions | undefined][] = [];
    const fetch = async (url: string, opts?: FetchOptions) => (asked.push([url, opts]), url.endsWith(".rss") ? answer(feed(item("One", tag("https://shows.example/1.vtt"))), "application/rss+xml") : answer(vtt, "text/vtt"));
    expect(await feedFromLink("https://shows.example/a.rss", fetch)).toMatchObject({ ok: true, feed: { total: 1 } });
    const read = await transcriptFromLink("https://shows.example/1.vtt", " One ", "The show", fetch);
    expect(read).toMatchObject({ ok: true, kind: "podcast", title: "One", author: "The show" });
    expect(asked).toEqual([["https://shows.example/a.rss", FEED_FETCH], ["https://shows.example/1.vtt", TRANSCRIPT_FETCH]]);
  });
  it("times sent as plain text are read too; plain words stay whole; a page gives its text", async () => {
    const read = async (body: string, type: string) => transcriptFromLink("https://shows.example/1", 5, undefined, async () => answer(body, type));
    expect(await read(vtt, "text/plain")).toMatchObject({ ok: true, title: "Podcast episode", author: null, text: expect.stringContaining("[0:30] ") });
    expect(await read(` ${SENTENCE} `.repeat(5), "text/plain")).toMatchObject({ ok: true, text: ` ${SENTENCE} `.repeat(5).trim() });
    const html = await read(`<html><body><article>${`<p>${`${SENTENCE} `.repeat(4)}</p>`.repeat(6)}</article></body></html>`, "text/html");
    expect(html.ok && html.text).toContain("keeps one list");
    expect(html.ok && html.text).not.toContain("<p>");
  });
  it("plain text with a time line in it, or with words around its time lines, is kept whole: no word is dropped", async () => {
    const read = async (body: string) => transcriptFromLink("https://shows.example/1", "t", "s", async () => answer(body, "text/plain"));
    const one = `${SENTENCE}\n\n00:00:01,000 --> 00:00:02,000\n${SENTENCE}\n\n${SENTENCE}`;
    const around = `${vtt}\n\nNotes by the host. ${SENTENCE}`;
    for (const body of [one, around]) {
      const out = await read(body);
      for (const word of new Set(body.split(/\s+/).filter((w) => /[a-z]/i.test(w)))) expect(out.ok && out.text, word).toContain(word);
    }
    expect(await read(vtt)).toMatchObject({ ok: true, text: expect.not.stringContaining("-->") });
  });
  it("a transcript that is too short is said to be that, not unreadable", async () => {
    expect(await transcriptFromLink("https://shows.example/1.vtt", "t", "s", async () => answer("WEBVTT\n\n00:01.000 --> 00:02.000\nHello.\n", "text/vtt"))).toEqual({ ok: false, message: SHORT_TRANSCRIPT_MESSAGE });
  });
  it("every failure is said in plain words", async () => {
    const failing = (err: unknown) => async () => Promise.reject(err);
    expect(await feedFromLink("https://shows.example/", async () => answer("<html></html>", "text/xml"))).toMatchObject({ ok: false, message: expect.stringContaining("isn't a podcast feed") });
    expect(await feedFromLink("https://shows.example/", failing(new ReaderImportError("unsupported_type", "x")))).toMatchObject({ message: expect.stringContaining("isn't a podcast feed") });
    expect(await feedFromLink("https://shows.example/", failing(new ReaderImportError("too_large", "x")))).toMatchObject({ message: expect.stringContaining("too large") });
    expect(await feedFromLink("https://shows.example/", failing(new Error("inner words")))).toEqual({ ok: false, message: "Couldn't read that feed." });
    expect(await transcriptFromLink("https://shows.example/", "t", "s", failing(new Error("inner words")))).toEqual({ ok: false, message: NO_TRANSCRIPT_MESSAGE });
    expect(await transcriptFromLink("https://shows.example/", "t", "s", async () => answer("WEBVTT\n\nshort", "text/vtt"))).toEqual({ ok: false, message: NO_TRANSCRIPT_MESSAGE });
  });
});
