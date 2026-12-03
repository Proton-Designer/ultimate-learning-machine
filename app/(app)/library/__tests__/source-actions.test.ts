// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const order: string[] = [];
const requireUser = vi.fn(async () => (order.push("who"), { userId: "u" }));
const available = vi.fn(async () => true);
const textFromLink = vi.fn(async (_l: unknown) => (order.push("fetch"), { ok: false, message: "x" }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/self-mastery/ingestion-availability", () => ({ isIngestionAvailable: () => available(), INGESTION_UNAVAILABLE_MESSAGE: "not now" }));
vi.mock("@/lib/self-mastery/sources/from-link", () => ({ textFromLink: (l: unknown) => textFromLink(l) }));

import { readLink } from "../source-actions";

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
});

describe("reading a link for 'Add a book'", () => {
  it("asks who is signed in first, and fetches nothing for a visitor", async () => {
    await readLink("https://example.com");
    expect(order).toEqual(["who", "fetch"]);
    requireUser.mockRejectedValueOnce(new Error("NEXT_REDIRECT /login"));
    order.length = 0;
    await expect(readLink("https://example.com")).rejects.toThrow("NEXT_REDIRECT");
    expect(order).toEqual([]);
  });

  it("fetches nothing while books can't be added", async () => {
    available.mockResolvedValueOnce(false);
    expect(await readLink("https://example.com")).toEqual({ ok: false, message: "not now" });
    expect(textFromLink).not.toHaveBeenCalled();
  });
});
