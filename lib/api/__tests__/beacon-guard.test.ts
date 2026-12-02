import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { notSignedIn, readBeaconJson, refuseUnsafeBeacon } from "../beacon-guard";

const URL_ = "http://localhost:3000/api/reader/position";
const post = (body: BodyInit | null, headers: Record<string, string> = {}) => new NextRequest(URL_, { method: "POST", body, headers });

describe("refuseUnsafeBeacon", () => {
  it("refuses another site's origin and cross-site fetch metadata; lets a same-origin request on", () => {
    expect(refuseUnsafeBeacon(post("{}", { origin: "https://evil.example" }), 100)?.status).toBe(403);
    expect(refuseUnsafeBeacon(post("{}", { "sec-fetch-site": "cross-site" }), 100)?.status).toBe(403);
    expect(refuseUnsafeBeacon(post("{}", { "sec-fetch-site": "same-site" }), 100)?.status).toBe(403);
    expect(refuseUnsafeBeacon(post("{}", { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" }), 100)).toBeNull();
    expect(refuseUnsafeBeacon(post("{}"), 100)).toBeNull();
  });
  it("refuses a declared length over the limit before anything is read", () => {
    expect(refuseUnsafeBeacon(post("{}", { "content-length": "101" }), 100)?.status).toBe(413);
    expect(refuseUnsafeBeacon(post("{}", { "content-length": "100" }), 100)).toBeNull();
  });
});

describe("notSignedIn", () => {
  it("is a 401 with a plain message", async () => {
    const r = notSignedIn();
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ ok: false, message: "Not signed in." });
  });
});

describe("readBeaconJson", () => {
  it("reads a JSON body inside the limit", async () => {
    expect(await readBeaconJson(post('{"a":1}'), 100)).toEqual({ body: { a: 1 } });
  });
  it("refuses a body that is not JSON, and an empty one", async () => {
    for (const body of ["not json", "", null]) {
      const r = await readBeaconJson(post(body), 100);
      expect(r).toBeInstanceOf(NextResponse);
      expect((r as NextResponse).status).toBe(400);
    }
  });
  it("counts the real bytes: multi-byte text that is under the limit in characters but over it in bytes is refused", async () => {
    const r = await readBeaconJson(post(JSON.stringify({ t: "é".repeat(60) })), 100); // 60 characters, 120+ bytes
    expect((r as NextResponse).status).toBe(413);
  });
  it("a body with NO declared length that goes over the limit is refused and the read stops early (it is not read to the end)", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        if (pulled > 500) return controller.close();
        controller.enqueue(new TextEncoder().encode("x".repeat(1024)));
      },
    });
    const request = new NextRequest(new Request(URL_, { method: "POST", body: stream, duplex: "half" } as RequestInit & { duplex: "half" }));
    const r = await readBeaconJson(request, 2048);
    expect((r as NextResponse).status).toBe(413);
    expect(pulled).toBeLessThan(20); // stopped after a few pieces, nowhere near the 500 on offer
  });
});
