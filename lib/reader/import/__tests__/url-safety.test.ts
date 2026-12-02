import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// What importing a web address must never do. The address guard, the redirect re-check, the lookup guard, the size / time /
// redirect limits and "send nothing of ours" are each pinned here; planted mistakes (one per rule) are listed in card9a-notes.md.

const lookups: Record<string, string[]> = {};
vi.mock("node:dns", async (importOriginal) => {
  const real = (await importOriginal()) as typeof import("node:dns");
  const lookup = (hostname: string, options: unknown, cb: (...a: unknown[]) => void) => {
    const planned = lookups[hostname];
    if (!planned) return (real.lookup as unknown as (...a: unknown[]) => void)(hostname, options, cb);
    cb(null, planned.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })));
  };
  return { ...real, default: { ...real, lookup }, lookup };
});

import { fetchUrl } from "../url";
import { importUrl } from "../index";
import { ReaderImportError } from "../errors";

describe("an address guard that runs when the name is looked up, on every hop", () => {
  let server: http.Server;
  let port: number;
  const seen: http.IncomingHttpHeaders[] = [];
  const only127 = (ip: string) => ip === "127.0.0.1";

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seen.push(req.headers);
      const u = req.url ?? "/";
      if (u === "/ok") return void res.writeHead(200, { "content-type": "text/html" }).end("<html><body>fine</body></html>");
      if (u === "/rebind") return void res.writeHead(302, { location: `http://rebind.test:${port}/ok` }).end();
      if (u === "/to-file") return void res.writeHead(302, { location: "file:///etc/passwd" }).end();
      if (u === "/to-ftp") return void res.writeHead(302, { location: "ftp://example.com/x" }).end();
      if (u === "/to-creds") return void res.writeHead(302, { location: `http://user:pw@127.0.0.1:${port}/ok` }).end();
      if (u === "/five") return void res.writeHead(302, { location: "/four" }).end();
      if (u === "/four") return void res.writeHead(302, { location: "/three" }).end();
      if (u === "/three") return void res.writeHead(302, { location: "/two" }).end();
      if (u === "/two") return void res.writeHead(302, { location: "/one" }).end();
      if (u === "/one") return void res.writeHead(302, { location: "/ok" }).end();
      if (u === "/page") {
        return void res
          .writeHead(200, { "content-type": "text/html; charset=utf-8" })
          .end(
            `<html><head><title>An article</title><script>window.steal = document.cookie</script><style>.x{background:url(http://evil.test/x)}</style></head>` +
              `<body><nav>menu</nav><article><h1>An article</h1><p onclick="alert('xss')">Reading is a skill that improves with steady practice and good habits over many weeks.</p>` +
              `<p>Another paragraph with enough words to look like a real article, so that extraction keeps it.</p>` +
              `<iframe src="http://evil.test/frame"></iframe><script>alert('inline')</script><p>A third paragraph closes the piece with a few more ordinary words.</p></article></body></html>`,
          );
      }
      res.writeHead(200).end("x");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => {
    server.closeAllConnections?.();
    server.close();
  });
  beforeEach(() => {
    seen.length = 0;
    for (const k of Object.keys(lookups)) delete lookups[k];
  });

  it("refuses a name that resolves to a private address (checked at the moment of connecting)", async () => {
    lookups["internal.test"] = ["10.1.2.3"];
    await expect(fetchUrl(`http://internal.test:${port}/ok`)).rejects.toMatchObject({ code: "fetch_failed", message: expect.stringMatching(/private or local/) });
    expect(seen).toHaveLength(0);
  });

  it("refuses a name when ANY of its addresses is private (one public answer does not make it safe)", async () => {
    lookups["mixed.test"] = ["93.184.216.34", "169.254.169.254"];
    await expect(fetchUrl(`http://mixed.test:${port}/ok`)).rejects.toMatchObject({ code: "fetch_failed", message: expect.stringMatching(/private or local/) });
    expect(seen).toHaveLength(0);
  });

  it("looks the name up AGAIN on a redirect: a name that was fine on the first hop and resolves privately on the next is refused", async () => {
    lookups["good.test"] = ["127.0.0.1"];
    lookups["rebind.test"] = ["10.9.9.9"];
    await expect(fetchUrl(`http://good.test:${port}/rebind`, { isAddressAllowed: only127 })).rejects.toMatchObject({
      code: "fetch_failed",
      message: expect.stringMatching(/private or local/),
    });
    expect(seen.map((h) => h.host)).toEqual([`good.test:${port}`]); // only the first hop was ever requested
  });

  it("refuses a redirect to a non-web scheme or to a link with a password", async () => {
    for (const path of ["/to-file", "/to-ftp", "/to-creds"]) {
      await expect(fetchUrl(`http://127.0.0.1:${port}${path}`, { isAddressAllowed: only127 })).rejects.toBeInstanceOf(ReaderImportError);
    }
  });

  it("allows at most 3 redirects: three hops are followed, a fourth is refused", async () => {
    // /one -> /ok is 1 redirect; /three -> /two -> /one -> /ok is 3; /five is 5
    expect((await fetchUrl(`http://127.0.0.1:${port}/three`, { isAddressAllowed: only127 })).finalUrl).toBe(`http://127.0.0.1:${port}/ok`);
    await expect(fetchUrl(`http://127.0.0.1:${port}/four`, { isAddressAllowed: only127 })).rejects.toMatchObject({ message: expect.stringMatching(/too many times/) });
  });

  it("sends nothing of ours: no cookies, no authorization, no referrer, only a fixed set of headers", async () => {
    await fetchUrl(`http://127.0.0.1:${port}/ok`, { isAddressAllowed: only127 });
    const names = Object.keys(seen[0]).sort();
    expect(names).toEqual(["accept", "accept-encoding", "connection", "host", "user-agent"]);
    expect(seen[0]["accept-encoding"]).toBe("identity");
    expect(seen[0]["user-agent"]).toMatch(/ULMReader/);
  });

  it("never stores a page's scripts: the document built from an imported page holds only its readable text", async () => {
    const result = await importUrl(`http://127.0.0.1:${port}/page`, {
      fetchImpl: (u) => fetchUrl(u, { isAddressAllowed: only127 }),
    });
    const stored = JSON.stringify(result.doc);
    for (const forbidden of ["steal", "document.cookie", "alert(", "onclick", "xss", "evil.test", "<script", "<iframe", "<style", "background:url"]) {
      expect(stored, `the stored document must not contain "${forbidden}"`).not.toContain(forbidden);
    }
    expect(stored).toContain("steady");
    expect(stored).toContain("third");
  });
});
