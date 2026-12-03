import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { CACHE, PACK_KEY } from "../browser";

function load(opts: { online?: boolean; kept?: boolean }) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const reply = new Response("from the server");
  const fetch = vi.fn(async () => { if (opts.online) return reply; throw new TypeError("offline"); });
  const match = vi.fn(async () => (opts.kept ? new Response("{}") : undefined));
  const self = { addEventListener: (t: string, fn: (e: unknown) => void) => (handlers[t] = fn), location: { origin: "https://ulm.test" }, clients: {}, registration: {} };
  vm.runInNewContext(readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8"), { self, URL, fetch, caches: { match }, Response });
  const go = (method: string, mode: string) => {
    let answer: Promise<Response> | null = null;
    handlers.fetch!({ request: { method, mode, url: "https://ulm.test/review" }, respondWith: (p: Promise<Response>) => (answer = p) });
    return answer as Promise<Response> | null;
  };
  return { go, match, reply };
}

describe("public/sw.js without internet", () => {
  it("online it hands on the server's reply as it is", async () => {
    const sw = load({ online: true, kept: true });
    expect(await sw.go("GET", "navigate")).toBe(sw.reply);
    expect(sw.match).not.toHaveBeenCalled();
  });
  it("touches nothing but opening a page", () => {
    const sw = load({ kept: true });
    for (const [m, mode] of [["POST", "navigate"], ["GET", "cors"], ["GET", "no-cors"], ["GET", "same-origin"]] as const) expect(sw.go(m, mode)).toBeNull();
  });
  it("offline with something kept: its own page, which may load nothing from anywhere", async () => {
    const sw = load({ kept: true });
    const r = (await sw.go("GET", "navigate"))!;
    expect(r.headers.get("content-security-policy")).toContain("default-src 'none'");
    const html = await r.text();
    expect(html).toContain("ULM without internet");
    expect(html).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|eval\(/);
    expect(html).toContain(`caches.match("${PACK_KEY}",{cacheName:"${CACHE}"})`);
    expect(sw.match).toHaveBeenCalledWith(PACK_KEY, { cacheName: CACHE });
  });
  it("offline with nothing kept: the browser's own failure", async () => {
    await expect(load({}).go("GET", "navigate")).rejects.toThrow("offline");
  });
  it("the page's own script can be read by a browser", async () => {
    const html = await (await load({ kept: true }).go("GET", "navigate"))!.text();
    expect(() => new vm.Script(/<script>([\s\S]*)<\/script>/.exec(html)![1]!)).not.toThrow();
  });
});
