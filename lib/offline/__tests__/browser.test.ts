import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CACHE, keepOnlyOwn, PACK_KEY, readPack, removePack, savePack } from "../browser";
import type { OfflinePack } from "../pack";

const pack: OfflinePack = { owner: "me", madeAt: "2026-12-03T00:00:00Z", ideas: [], stories: [], cards: [{ prompt: "p", answer: "a" }] };
let kept: Map<string, string>;
let order: string[];

beforeEach(() => {
  kept = new Map();
  order = [];
  vi.stubGlobal("window", { caches: {} });
  vi.stubGlobal("navigator", { serviceWorker: { register: async () => void order.push("worker"), ready: Promise.resolve() } });
  vi.stubGlobal("caches", {
    open: async (name: string) => ({ put: async (key: string, r: Response) => { order.push("put"); kept.set(`${name}${key}`, await r.text()); } }),
    match: async (key: string, o: { cacheName: string }) => { const t = kept.get(`${o.cacheName}${key}`); return t === undefined ? undefined : new Response(t); },
    delete: async (name: string) => { for (const k of [...kept.keys()]) if (k.startsWith(name)) kept.delete(k); return true; },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("what is kept for use without internet", () => {
  it("is put there after the worker is ready, and can be read again", async () => {
    await savePack(pack);
    expect(order).toEqual(["worker", "put"]);
    expect([...kept.keys()]).toEqual([`${CACHE}${PACK_KEY}`]);
    expect(await readPack()).toEqual(pack);
  });
  it("removing removes all of it and never throws", async () => {
    await savePack(pack);
    expect(await removePack()).toBe(true);
    expect(kept.size).toBe(0);
    vi.stubGlobal("caches", { delete: async () => { throw new Error("x"); } });
    expect(await removePack()).toBe(false);
  });
  it("the person's own stays; another person's, or one that can't be read, goes", async () => {
    await savePack(pack);
    await keepOnlyOwn("me");
    expect(kept.size).toBe(1);
    await keepOnlyOwn("someone else");
    expect(kept.size).toBe(0);
    kept.set(`${CACHE}${PACK_KEY}`, "not json");
    await keepOnlyOwn("me");
    expect(kept.size).toBe(0);
  });
  it("a browser without it: nothing kept, nothing thrown", async () => {
    vi.stubGlobal("window", {});
    expect(await readPack()).toBeNull();
    expect(await removePack()).toBe(true);
  });
});
