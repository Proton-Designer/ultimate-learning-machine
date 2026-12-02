// @vitest-environment node
import { describe, expect, it } from "vitest";
import { BODY_LIMIT_AUTHORIZE, BODY_LIMIT_REGISTER, BODY_LIMIT_TOKEN, NO_STORE, noStoreJson, readLimitedText } from "../http-safety";

const post = (body: string | ReadableStream, headers: Record<string, string> = {}) =>
  new Request("https://ulm.example.com/x", { method: "POST", headers, body, ...(typeof body === "string" ? {} : { duplex: "half" }) } as RequestInit);

describe("readLimitedText", () => {
  it("reads a body under the limit whole", async () => {
    expect(await readLimitedText(post("a=1&b=2"), 100)).toBe("a=1&b=2");
  });
  it("reads an empty body as an empty text", async () => {
    expect(await readLimitedText(new Request("https://x.test/", { method: "POST" }), 10)).toBe("");
  });
  it("accepts a body of exactly the limit and refuses one byte more", async () => {
    expect(await readLimitedText(post("x".repeat(50)), 50)).toBe("x".repeat(50));
    expect(await readLimitedText(post("x".repeat(51)), 50)).toBeNull();
  });
  it("refuses a declared length over the limit without reading the body", async () => {
    const body = new ReadableStream({ pull(c) { c.enqueue(new TextEncoder().encode("x")); c.close(); } });
    const request = post(body, { "content-length": "999999" });
    expect(await readLimitedText(request, 100)).toBeNull();
    expect(request.bodyUsed).toBe(false);
  });
  it("cuts off a body that is larger than it declared (a lying length) while reading, and stops reading", async () => {
    let chunks = 0;
    const body = new ReadableStream({ pull(c) { chunks++; c.enqueue(new TextEncoder().encode("x".repeat(40))); if (chunks > 1000) c.close(); } });
    expect(await readLimitedText(post(body, { "content-length": "10" }), 100)).toBeNull();
    expect(chunks).toBeLessThan(10);
  });
  it("refuses a negative or non-numeric declared length", async () => {
    expect(await readLimitedText(post("ok", { "content-length": "-1" }), 100)).toBeNull();
    expect(await readLimitedText(post("ok", { "content-length": "abc" }), 100)).toBeNull();
  });
  it("counts bytes, not characters", async () => {
    expect(await readLimitedText(post("é".repeat(30)), 50)).toBeNull(); // 60 bytes
    expect(await readLimitedText(post("é".repeat(25)), 50)).toBe("é".repeat(25));
  });
});

describe("limits and no-store", () => {
  it("the limits are small and in bytes", () => {
    expect(BODY_LIMIT_REGISTER).toBeLessThanOrEqual(16 * 1024);
    expect(BODY_LIMIT_TOKEN).toBeLessThanOrEqual(8 * 1024);
    expect(BODY_LIMIT_AUTHORIZE).toBeLessThanOrEqual(16 * 1024);
  });
  it("NO_STORE forbids caching", () => {
    expect(NO_STORE["cache-control"]).toBe("no-store");
    expect(NO_STORE.pragma).toBe("no-cache");
  });
  it("noStoreJson answers JSON that is never cached", async () => {
    const r = noStoreJson({ a: 1 }, { status: 201 });
    expect(r.status).toBe(201);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ a: 1 });
  });
});
