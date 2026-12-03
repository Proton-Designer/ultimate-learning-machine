import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTimeoutFetch, timeoutFetch, AUTH_TIMEOUT_MS, REST_TIMEOUT_MS } from "../timeout-fetch";
import { isServiceUnavailable } from "../availability";

const hang = (signal: AbortSignal | null | undefined) =>
  new Promise<Response>((_res, rej) => {
    if (signal?.aborted) rej(signal.reason ?? new Error("aborted"));
    signal?.addEventListener("abort", () => rej(signal.reason ?? Object.assign(new Error("aborted"), { name: "AbortError" })));
  });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("timeoutFetch: a database or auth call that never answers ends with an error", () => {
  it("passes a normal answer through untouched", async () => {
    const base = vi.fn(async () => new Response("ok", { status: 200 }));
    const f = createTimeoutFetch(base, { authMs: 1000, restMs: 2000 });
    const res = await f("https://p.example/rest/v1/books?select=id", { method: "GET" });
    expect(await res.text()).toBe("ok");
    expect(base).toHaveBeenCalledTimes(1);
  });

  it("aborts a REST call after its limit, with an error that counts as 'service unavailable'", async () => {
    const base = vi.fn((_u: unknown, init?: RequestInit) => hang(init?.signal));
    const f = createTimeoutFetch(base as never, { authMs: 1000, restMs: 2000 });
    const p = f("https://p.example/rest/v1/user_settings", { method: "POST" });
    const caught = p.then(() => null, (e) => e);
    await vi.advanceTimersByTimeAsync(1999);
    expect(base).toHaveBeenCalledTimes(1);
    let settled = false;
    void caught.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false); // not before the limit
    await vi.advanceTimersByTimeAsync(2);
    const err = await caught;
    expect(err).toBeTruthy();
    expect(isServiceUnavailable(err)).toBe(true);
  });

  it("uses the shorter limit for the auth service", async () => {
    const base = vi.fn((_u: unknown, init?: RequestInit) => hang(init?.signal));
    const f = createTimeoutFetch(base as never, { authMs: 1000, restMs: 2000 });
    const caught = f("https://p.example/auth/v1/user", {}).then(() => null, (e) => e);
    await vi.advanceTimersByTimeAsync(1001);
    expect(await caught).toBeTruthy();
  });

  it("NEVER cuts off Storage (uploads of big books are slow and working)", async () => {
    const seen: { signal?: AbortSignal | null } = {};
    const base = vi.fn(async (_u: unknown, init?: RequestInit) => {
      seen.signal = init?.signal;
      await new Promise((r) => setTimeout(r, 10 * 60 * 1000));
      return new Response("stored");
    });
    const f = createTimeoutFetch(base as never, { authMs: 1000, restMs: 2000 });
    const p = f("https://p.example/storage/v1/object/books/u/x.epub", { method: "POST" });
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 1);
    expect(await (await p).text()).toBe("stored");
    expect(seen.signal?.aborted ?? false).toBe(false);
  });

  it("stops the clock once the answer has started, so a slow body read is not cut off", async () => {
    const base = vi.fn(async () => new Response("late body", { status: 200 }));
    const f = createTimeoutFetch(base as never, { authMs: 1000, restMs: 2000 });
    const res = await f("https://p.example/rest/v1/books", {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await res.text()).toBe("late body");
  });

  it("a body that is still being read when the limit would have passed is NOT cut off (the clock stops when the answer starts)", async () => {
    // A body stream tied to the request's signal: it errors the moment the signal aborts.
    const base = vi.fn(async (_u: unknown, init?: RequestInit) => {
      const signal = init?.signal;
      const body = new ReadableStream({
        start(controller) {
          signal?.addEventListener("abort", () => controller.error(new Error("body cut off")));
          setTimeout(() => {
            controller.enqueue(new TextEncoder().encode("whole body"));
            controller.close();
          }, 5000);
        },
      });
      return new Response(body, { status: 200 });
    });
    const f = createTimeoutFetch(base as never, { authMs: 1000, restMs: 2000 });
    const res = await f("https://p.example/rest/v1/books", {});
    const text = res.text();
    await vi.advanceTimersByTimeAsync(6000);
    expect(await text).toBe("whole body");
  });

  it("still honours the caller's own abort signal", async () => {
    const base = vi.fn((_u: unknown, init?: RequestInit) => hang(init?.signal));
    const f = createTimeoutFetch(base as never, { authMs: 1000, restMs: 2000 });
    const own = new AbortController();
    const caught = f("https://p.example/rest/v1/x", { signal: own.signal }).then(() => null, (e) => e);
    own.abort();
    expect(await caught).toBeTruthy();
  });

  it("an already-aborted caller signal fails at once", async () => {
    const base = vi.fn((_u: unknown, init?: RequestInit) => hang(init?.signal));
    const f = createTimeoutFetch(base as never, { authMs: 1000, restMs: 2000 });
    const own = new AbortController();
    own.abort();
    await expect(f("https://p.example/rest/v1/x", { signal: own.signal })).rejects.toBeTruthy();
  });

  it("accepts a Request object and a URL object as the address", async () => {
    const base = vi.fn((_u: unknown, init?: RequestInit) => hang(init?.signal));
    const f = createTimeoutFetch(base as never, { authMs: 1000, restMs: 2000 });
    const a = f(new URL("https://p.example/auth/v1/user"), {}).then(() => null, (e) => e);
    const b = f(new Request("https://p.example/rest/v1/x"), undefined).then(() => null, (e) => e);
    await vi.advanceTimersByTimeAsync(2001);
    expect(await a).toBeTruthy();
    expect(await b).toBeTruthy();
  });

  it("the real limits are sensible: auth 8 s, rest 20 s, and the default export is wired to them", () => {
    expect(AUTH_TIMEOUT_MS).toBe(8_000);
    expect(REST_TIMEOUT_MS).toBe(20_000);
    expect(typeof timeoutFetch).toBe("function");
  });
  describe("15g (finding a): the limit is chosen by the PATH of the address, never by text in its query", () => {
    const hangs = () => vi.fn((_u: unknown, init?: RequestInit) => hang(init?.signal));
    it("a REST call whose query mentions /storage/v1/ is still cut off at the REST limit (it is not mistaken for Storage)", async () => {
      const base = hangs();
      const f = createTimeoutFetch(base as never, { authMs: 1000, restMs: 2000 });
      const caught = f("https://p.example/rest/v1/chunks?text=ilike.*%2Fstorage%2Fv1%2F*&note=/storage/v1/x", { method: "GET" }).then(() => null, (e) => e);
      await vi.advanceTimersByTimeAsync(2001);
      expect(await caught).toBeTruthy();
    });
    it("a REST call whose query mentions /auth/v1/ gets the REST limit, not the shorter auth one", async () => {
      const base = hangs();
      const f = createTimeoutFetch(base as never, { authMs: 1000, restMs: 2000 });
      let settled = false;
      const caught = f("https://p.example/rest/v1/books?title=eq./auth/v1/user", { method: "GET" }).then(() => null, (e) => { settled = true; return e; });
      await vi.advanceTimersByTimeAsync(1500);
      expect(settled).toBe(false); // an auth limit (1000) would have ended it by now
      await vi.advanceTimersByTimeAsync(600);
      expect(await caught).toBeTruthy();
    });
    it("a Storage call stays exempt even when its query mentions /rest/v1/ or /auth/v1/, and an auth call whose query mentions /storage/v1/ keeps its auth limit", async () => {
      const seen: { signal?: AbortSignal | null } = {};
      const slow = vi.fn(async (_u: unknown, init?: RequestInit) => {
        seen.signal = init?.signal;
        await new Promise((r) => setTimeout(r, 60_000));
        return new Response("stored");
      });
      const f = createTimeoutFetch(slow as never, { authMs: 1000, restMs: 2000 });
      const p = f("https://p.example/storage/v1/object/books/x?next=/rest/v1/a&b=/auth/v1/c", { method: "POST" });
      await vi.advanceTimersByTimeAsync(60_001);
      expect((await p).status).toBe(200);
      expect(seen.signal).toBeUndefined(); // never given a clock
      const base = hangs();
      const g = createTimeoutFetch(base as never, { authMs: 1000, restMs: 2000 });
      const caught = g("https://p.example/auth/v1/token?redirect_to=/storage/v1/x", { method: "POST" }).then(() => null, (e) => e);
      await vi.advanceTimersByTimeAsync(1001);
      expect(await caught).toBeTruthy();
    });
    it("a relative or odd address still works (the path is cut before ? and #)", async () => {
      const base = hangs();
      const f = createTimeoutFetch(base as never, { authMs: 1000, restMs: 2000 });
      const caught = f("/rest/v1/books?x=/storage/v1/", { method: "GET" }).then(() => null, (e) => e);
      await vi.advanceTimersByTimeAsync(2001);
      expect(await caught).toBeTruthy();
    });
  });
});
