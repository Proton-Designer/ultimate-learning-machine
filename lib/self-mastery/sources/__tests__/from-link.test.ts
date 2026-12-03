// @vitest-environment node
// The rules of the one request ULM's server makes for a link (card F19). A local web server stands in for the internet; the tests open the address check for it
// only where a test needs to reach it.
import http from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fetchUrl, type FetchOptions } from "@/lib/reader/import/url";
import { CAPTION_FETCH, LINK_MAX_BYTES, LINK_TIMEOUT_MS, PAGE_FETCH, textFromLink } from "../from-link";
import { NO_CAPTIONS_MESSAGE } from "../rules";

const SENTENCE = "A made-up shop keeps one list on the wall so that nobody has to remember what comes next. ";
const ARTICLE = `<!doctype html><html><head><title>The calm shop</title></head><body><nav>Menu</nav><article><h1>The calm shop</h1>${Array.from({ length: 8 }, () => `<p>${SENTENCE.repeat(4)}</p>`).join("")}</article></body></html>`;

let server: http.Server;
let base: string;
const seen: { path: string; headers: http.IncomingHttpHeaders }[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const path = req.url ?? "/";
    seen.push({ path, headers: req.headers });
    const send = (type: string | null, body: string | Buffer) => {
      if (type) res.setHeader("content-type", type);
      res.end(body);
    };
    const hop = /^\/hop(\d)$/.exec(path);
    if (hop) {
      const n = Number(hop[1]);
      res.writeHead(302, { location: n > 1 ? `/hop${n - 1}` : "/article" });
      return res.end();
    }
    if (path === "/article") return send("text/html; charset=utf-8", ARTICLE);
    if (path === "/notes") return send("Text/Plain; charset=utf-8", SENTENCE.repeat(5));
    if (path === "/short") return send("text/plain", "Too short.");
    if (path === "/big") return send("text/plain", Buffer.alloc(LINK_MAX_BYTES + 10, 97));
    if (path === "/untyped") return send(null, SENTENCE.repeat(5));
    if (path === "/pdf" || path === "/image" || path === "/xml") {
      res.writeHead(200, { "content-type": path === "/pdf" ? "application/pdf" : path === "/image" ? "image/png" : "text/xml" });
      res.write("endless: the body is never finished");
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** The real request with the real rules, except that this local server may be reached: its address, and plain http for the path that is asked for. */
const local = (path: string) =>
  vi.fn((_url: string, opts: FetchOptions = {}) =>
    fetchUrl(`${base}${path}`, { ...opts, timeoutMs: 4000, isAddressAllowed: (ip) => ip === "127.0.0.1", isUrlAllowed: (u) => u.port === new URL(base).port || opts.isUrlAllowed!(u) }),
  );
const read = (path: string) => textFromLink("https://a-made-up-site.example/page", local(path));

describe("a link is read once, under these rules", () => {
  it("https only: nothing is asked for an http link, and a redirect to http is refused", async () => {
    const fetch = vi.fn();
    expect(await textFromLink("http://example.com/a", fetch)).toEqual({ ok: false, message: "Only https links can be used here." });
    for (const bad of ["ftp://example.com/a", "file:///etc/passwd", "https://user:pw@example.com/", "not a link", "", 7, `https://example.com/${"a".repeat(2000)}`]) {
      expect((await textFromLink(bad, fetch)).ok).toBe(false);
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(PAGE_FETCH.isUrlAllowed!(new URL("http://example.com/"))).toBe(false);
    expect(PAGE_FETCH.isUrlAllowed!(new URL("https://example.com/"))).toBe(true);
    // the first address is let through here, the second one (plain http again) must meet the real rule
    const redirected = await textFromLink("https://a-made-up-site.example/", (_u, opts = {}) =>
      fetchUrl(`${base}/hop1`, { ...opts, isAddressAllowed: () => true, isUrlAllowed: (u) => u.pathname === "/hop1" || opts.isUrlAllowed!(u) }),
    );
    expect(redirected).toEqual({ ok: false, message: "Only https links can be used here." });
  });

  it("never a private or local address, written as numbers or found by name", async () => {
    for (const link of ["https://127.0.0.1/", "https://localhost/", "https://[::1]/", "https://10.0.0.8/", "https://169.254.169.254/latest/meta-data/", "https://192.168.1.1/", "https://[::ffff:127.0.0.1]/", "https://2130706433/"]) {
      const result = await textFromLink(link);
      expect(result, link).toMatchObject({ ok: false, message: expect.stringContaining("private or local") });
    }
  });

  it("at most 3 redirects, 10 seconds and 5 MB", async () => {
    expect([LINK_TIMEOUT_MS, PAGE_FETCH.timeoutMs, CAPTION_FETCH.timeoutMs]).toEqual([10_000, 10_000, 10_000]);
    expect([LINK_MAX_BYTES, PAGE_FETCH.maxBytes, CAPTION_FETCH.maxBytes]).toEqual([5_242_880, 5_242_880, 5_242_880]);
    expect(await read("/hop3")).toMatchObject({ ok: true });
    expect(await read("/hop4")).toMatchObject({ ok: false, message: expect.stringContaining("too many times") });
    expect(await read("/big")).toEqual({ ok: false, message: "That page is too large (limit 5 MB)." });
  });

  it("a web page or plain text only, decided before the body is read", async () => {
    for (const path of ["/pdf", "/image", "/xml", "/untyped"]) expect(await read(path), path).toEqual({ ok: false, message: "That link isn't a web page or a text file." });
    expect(await read("/notes")).toMatchObject({ ok: true, kind: "article", text: SENTENCE.repeat(5).trim() });
  });

  it("sends no cookie and no sign-in, and keeps the readable text of a page", async () => {
    seen.length = 0;
    const result = await read("/article");
    expect(result).toMatchObject({ ok: true, kind: "article", title: "The calm shop" });
    expect(result.ok && result.text).toContain("keeps one list on the wall");
    expect(result.ok && result.text).not.toContain("<p>");
    expect(seen).toHaveLength(1);
    expect(Object.keys(seen[0]!.headers).sort()).toEqual(["accept", "accept-encoding", "connection", "host", "user-agent"]);
    expect(await read("/short")).toMatchObject({ ok: false, message: expect.stringContaining("enough readable text") });
    expect(await read("/nowhere")).toMatchObject({ ok: false, message: "The site answered 404." });
  });
});

const page = (track: string) => `<html><head><title>A talk - YouTube</title></head><script>var x = {"captions":{"captionTracks":[{"baseUrl":"${track}","languageCode":"en"}]}};</script></html>`;
const XML = `<transcript>${Array.from({ length: 8 }, (_, i) => `<text start="${i * 30}" dur="30">${SENTENCE}</text>`).join("")}</transcript>`;
const answer = (body: string) => ({ finalUrl: "https://www.youtube.com/", contentType: "text/html", bytes: new TextEncoder().encode(body) });

describe("a YouTube link", () => {
  it("reads YouTube's own page and caption address, each under the rules", async () => {
    const fetch = vi.fn(async (url: string) => answer(url.includes("timedtext") ? XML : page("https://www.youtube.com/api/timedtext?v=abc\\u0026lang=en")));
    const result = await textFromLink("https://youtu.be/dQw4w9WgXcQ?t=3", fetch);
    expect(result).toMatchObject({ ok: true, kind: "captions", title: "A talk" });
    expect(result.ok && result.text.startsWith("[0:00] ")).toBe(true);
    expect(fetch.mock.calls).toEqual([
      ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", PAGE_FETCH],
      ["https://www.youtube.com/api/timedtext?v=abc&lang=en", CAPTION_FETCH],
    ]);
  });

  it("an address elsewhere in the page is never asked, and every failure says to paste the transcript", async () => {
    for (const track of ["https://evil.example/api/timedtext", "http://www.youtube.com/api/timedtext", "https://www.youtube.com/redirect?q=x", "https://www.youtube.com.evil.example/api/timedtext", "https://www.youtube.com:8443/api/timedtext"]) {
      const fetch = vi.fn(async () => answer(page(track)));
      expect(await textFromLink("https://www.youtube.com/watch?v=dQw4w9WgXcQ", fetch), track).toEqual({ ok: false, message: NO_CAPTIONS_MESSAGE });
      expect(fetch).toHaveBeenCalledTimes(1);
    }
    for (const fetch of [vi.fn(async () => answer("<html>no captions</html>")), vi.fn(async () => Promise.reject(new Error("down"))), vi.fn(async (url: string) => answer(url.includes("timedtext") ? "" : page("https://www.youtube.com/api/timedtext?v=1")))]) {
      expect(await textFromLink("https://m.youtube.com/watch?v=dQw4w9WgXcQ", fetch)).toEqual({ ok: false, message: NO_CAPTIONS_MESSAGE });
    }
    const none = vi.fn();
    expect(await textFromLink("https://www.youtube.com/@somebody", none)).toMatchObject({ ok: false });
    expect(none).not.toHaveBeenCalled();
  });

  it("the caption request may not be redirected away from YouTube's caption address", () => {
    expect(CAPTION_FETCH.isUrlAllowed!(new URL("https://www.youtube.com/api/timedtext?x=1"))).toBe(true);
    expect(CAPTION_FETCH.isUrlAllowed!(new URL("https://example.com/api/timedtext"))).toBe(false);
    expect(CAPTION_FETCH.isTypeAllowed!("text/xml; charset=UTF-8")).toBe(true);
    expect(CAPTION_FETCH.isTypeAllowed!("application/octet-stream")).toBe(false);
  });
});
