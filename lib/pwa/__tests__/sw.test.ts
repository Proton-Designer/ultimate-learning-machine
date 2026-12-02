import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { isAppPath } from "@/lib/notifications/app-path";

/** Runs public/sw.js against a fake service-worker scope and returns its handlers. */
function load() {
  const handlers: Record<string, (e: unknown) => void> = {};
  const showNotification = vi.fn(async () => {});
  const openWindow = vi.fn(async () => {});
  // a real service worker has URL and self.location; this fake scope is on the app's own origin
  const self = { addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn), registration: { showNotification }, clients: { openWindow }, location: { origin: "https://app.example.test" } };
  vm.runInNewContext(readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8"), { self, URL });
  const push = (data: unknown, raw = false) => {
    const waits: Promise<unknown>[] = [];
    handlers.push({ data: raw ? { json: () => { throw new Error("not json"); } } : data === undefined ? null : { json: () => data }, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    return Promise.all(waits);
  };
  const click = (url: unknown) => {
    const waits: Promise<unknown>[] = [];
    const close = vi.fn();
    handlers.notificationclick({ notification: { close, data: url === undefined ? undefined : { url } }, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    return { close, done: Promise.all(waits) };
  };
  return { push, click, showNotification, openWindow };
}

describe("public/sw.js", () => {
  it("shows the title and body it was sent and remembers the page to open", async () => {
    const sw = load();
    await sw.push({ title: "Cards are due", body: "5 cards are ready to review.", url: "/review" });
    expect(sw.showNotification).toHaveBeenCalledWith("Cards are due", { body: "5 cards are ready to review.", data: { url: "/review" } });
  });
  it("only a path inside the app is ever kept as the link (anything else becomes the home page)", async () => {
    const sw = load();
    for (const url of ["https://evil.example.com", "//evil.example.com", "javascript:alert(1)", 5, undefined]) {
      sw.showNotification.mockClear();
      await sw.push({ title: "t", body: "b", url });
      expect(sw.showNotification.mock.calls[0]).toEqual(["t", { body: "b", data: { url: "/" } }]);
    }
  });
  // The same list of links is run through the server's rule (isAppPath) and the service worker's own copy of it: they must agree.
  const LINKS: [string, boolean][] = [
    ["/review", true],
    ["/library/3f2c1c9e-0000-4000-8000-000000000001", true],
    ["/review?x=1#top", true],
    ["/", true],
    ["/a/b/../c", true],
    ["/.//still-inside", true], // resolves to a path on the same origin
    ["//evil.example", false],
    ["//app.example.test/x", false], // the app's OWN host after two slashes: harmless, but both rules must agree it is not an app path
    ["/\\evil.example", false], // a browser reads the backslash as a slash: //evil.example
    ["/\\/evil.example", false],
    ["/a\\b", false],
    ["/\t/evil.example", false], // a browser drops the tab: //evil.example
    ["/\n/evil.example", false],
    ["/\r/evil.example", false],
    ["/review\u0000", false],
    ["/review\u007f", false],
    ["https://evil.example", false],
    ["http://evil.example/x", false],
    ["javascript:alert(1)", false],
    ["data:text/html,x", false],
    ["review", false],
    ["", false],
    ["/" + "a".repeat(2001), false],
  ];
  it.each(LINKS)("the link %j: the server's rule and the service worker's rule both say %s", async (link, ok) => {
    expect(isAppPath(link)).toBe(ok);
    const sw = load();
    await sw.push({ title: "t", body: "b", url: link });
    expect(sw.showNotification.mock.calls[0]).toEqual(["t", { body: "b", data: { url: ok ? link : "/" } }]);
    const click = sw.click(link);
    await click.done;
    expect(sw.openWindow).toHaveBeenLastCalledWith(ok ? link : "/");
  });
  it("things that are not text are never a link", () => {
    for (const v of [5, null, undefined, {}, ["/review"]]) expect(isAppPath(v)).toBe(false);
  });
  it("a push with no data or data that is not JSON still shows something plain, and never throws", async () => {
    const sw = load();
    await sw.push(undefined);
    await sw.push(undefined, true);
    expect(sw.showNotification).toHaveBeenCalledTimes(2);
    expect(sw.showNotification.mock.calls[0]).toEqual(["ULM", { body: "", data: { url: "/" } }]);
  });
  it("very long text is cut", async () => {
    const sw = load();
    await sw.push({ title: "T".repeat(500), body: "B".repeat(900), url: "/review" });
    const [title, opts] = sw.showNotification.mock.calls[0] as unknown as [string, { body: string }];
    expect(title).toHaveLength(100);
    expect(opts.body).toHaveLength(200);
  });
  it("clicking closes the notification and opens its page; a missing or odd link opens the home page", async () => {
    const sw = load();
    const a = sw.click("/review");
    await a.done;
    expect(a.close).toHaveBeenCalled();
    expect(sw.openWindow).toHaveBeenLastCalledWith("/review");
    await sw.click(undefined).done;
    expect(sw.openWindow).toHaveBeenLastCalledWith("/");
  });
});
