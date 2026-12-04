// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const order: string[] = [];
const requireUser = vi.fn(async () => (order.push("who"), { userId: "u" }));
const available = vi.fn(async () => true);
const fetched = vi.fn(async (..._a: unknown[]) => (order.push("fetch"), { ok: false, message: "x" }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/self-mastery/ingestion-availability", () => ({ isIngestionAvailable: () => available(), INGESTION_UNAVAILABLE_MESSAGE: "not now" }));
vi.mock("@/lib/self-mastery/sources/from-podcast", () => ({ feedFromLink: (...a: unknown[]) => fetched(...a), transcriptFromLink: (...a: unknown[]) => fetched(...a) }));

import { readFeed, readTranscript } from "../source-actions";

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
});

describe.each([
  ["a podcast's feed", () => readFeed("https://shows.example/a.rss")],
  ["an episode's transcript", () => readTranscript("https://shows.example/1.vtt", "One", "Show")],
])("reading %s", (_name, call) => {
  it("asks who is signed in first, and fetches nothing for a visitor", async () => {
    await call();
    expect(order).toEqual(["who", "fetch"]);
    requireUser.mockRejectedValueOnce(new Error("NEXT_REDIRECT /login"));
    order.length = 0;
    await expect(call()).rejects.toThrow("NEXT_REDIRECT");
    expect(order).toEqual([]);
  });
  it("fetches nothing while books can't be added", async () => {
    available.mockResolvedValueOnce(false);
    expect(await call()).toEqual({ ok: false, message: "not now" });
    expect(fetched).not.toHaveBeenCalled();
  });
});
