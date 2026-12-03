import { describe, expect, it, vi } from "vitest";
import { enqueuePendingReview, loadPendingReviews, replayPendingReviews, type PendingReview } from "../offline-queue";
import type { createClient } from "@/lib/supabase/client";

function inMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: async (key: string) => store.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: async (key: string) => {
      store.delete(key);
    },
  };
}

function pendingReview(
  overrides: Partial<Omit<PendingReview, "queuedAt" | "attempts">> = {},
): Omit<PendingReview, "queuedAt" | "attempts"> {
  return {
    id: "review-1",
    cardId: "card-1",
    rating: 3,
    elapsedMs: 4000,
    answeredText: "my answer",
    aiFeedback: null,
    aiSuggestedRating: null,
    confidence: null,
    nextState: { reps: 1, stability: 2, difficulty: 5, due_at: "2026-08-20T00:00:00.000Z", state: "learning", learning_steps: 1 },
    ...overrides,
  };
}

interface ReviewsRow {
  rating: number;
  confidence: string | null;
  elapsed_ms: number;
  answered_text: string | null;
}

function rpcClient(
  handler: (cardId: string) => { data: unknown; error: { message: string; code?: string } | null },
  /** Backs `wasAlreadyApplied`'s `.from("reviews")...` lookup. Return `null` for "no row found". */
  reviewsLookup: (cardId: string) => ReviewsRow | null = () => null,
) {
  const calledCardIds: string[] = [];
  const calledArgs: Record<string, unknown>[] = [];
  const reviewsLookupCardIds: string[] = [];
  const rpc = vi.fn(async (_fn: string, args: { p_card_id: string }) => {
    calledCardIds.push(args.p_card_id);
    calledArgs.push(args);
    return handler(args.p_card_id);
  });

  const from = vi.fn((table: string) => {
    if (table !== "reviews") throw new Error(`test double doesn't support .from("${table}")`);
    let cardId = "";
    const chain = {
      select: vi.fn(() => chain),
      eq: vi.fn((_col: string, value: string) => {
        cardId = value;
        return chain;
      }),
      order: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      maybeSingle: vi.fn(async () => {
        reviewsLookupCardIds.push(cardId);
        return { data: reviewsLookup(cardId), error: null };
      }),
    };
    return chain;
  });

  return {
    client: { rpc, from } as unknown as ReturnType<typeof createClient>,
    calledCardIds,
    calledArgs,
    reviewsLookupCardIds,
  };
}

describe("enqueuePendingReview / loadPendingReviews", () => {
  it("stores and reloads a review", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview());
    const loaded = await loadPendingReviews(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.cardId).toBe("card-1");
  });

  it("preserves insertion order across multiple enqueues", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));
    await enqueuePendingReview(storage, pendingReview({ id: "b", cardId: "card-b" }));
    await enqueuePendingReview(storage, pendingReview({ id: "c", cardId: "card-c" }));
    const loaded = await loadPendingReviews(storage);
    const sorted = [...loaded].sort((x, y) => x.queuedAt - y.queuedAt);
    expect(sorted.map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("returns an empty array when storage is corrupt or empty", async () => {
    const storage = inMemoryStorage();
    await storage.setItem("self-mastery.session.offline-review-queue.v1", "not json{{{");
    expect(await loadPendingReviews(storage)).toEqual([]);
  });
});

describe("replayPendingReviews", () => {
  it("replays in queued order and clears successfully replayed items", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));
    await enqueuePendingReview(storage, pendingReview({ id: "b", cardId: "card-b" }));

    const { client, calledCardIds } = rpcClient((cardId) => ({ data: { id: `review-for-${cardId}` }, error: null }));
    const result = await replayPendingReviews(client, storage, "sess-current");

    expect(calledCardIds).toEqual(["card-a", "card-b"]);
    expect(result.succeeded).toEqual(["a", "b"]);
    expect(result.failures).toEqual([]);
    expect(await loadPendingReviews(storage)).toEqual([]);
  });

  it("uses the CURRENT sessionId passed to replayPendingReviews, not a session id captured at enqueue time", async () => {
    // Adaptation 3 (file header): a review queued before a relaunch or a multi-day
    // offline gap must not carry a stale session id — the caller resolves today's
    // real session immediately before calling replay, and every item in the pass
    // gets attributed to it.
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));

    const { client, calledArgs } = rpcClient(() => ({ data: { id: "review-a" }, error: null }));
    await replayPendingReviews(client, storage, "sess-resolved-at-replay-time");

    expect(calledArgs[0]?.["p_session_id"]).toBe("sess-resolved-at-replay-time");
  });

  it("passes p_confidence, using undefined (not null) when the review has no calibration tap", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a", confidence: null }));
    await enqueuePendingReview(storage, pendingReview({ id: "b", cardId: "card-b", confidence: "sure" }));

    const { client, calledArgs } = rpcClient(() => ({ data: { id: "review-x" }, error: null }));
    await replayPendingReviews(client, storage, "sess-1");

    expect(calledArgs[0]?.["p_confidence"]).toBeUndefined();
    expect(calledArgs[1]?.["p_confidence"]).toBe("sure");
  });

  it("PERMANENT failure (poison pill): drops the offending item but still attempts every other card — never blocks good writes", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));
    await enqueuePendingReview(storage, pendingReview({ id: "b", cardId: "card-b" }));
    await enqueuePendingReview(storage, pendingReview({ id: "c", cardId: "card-c" }));

    const { client, calledCardIds } = rpcClient((cardId) =>
      cardId === "card-b"
        ? { data: null, error: { message: "submit_review: no card_states row for card card-b / user u1" } }
        : { data: { id: `review-for-${cardId}` }, error: null },
    );

    const result = await replayPendingReviews(client, storage, "sess-1");

    // The whole poison-pill point: card-c is still attempted even though card-b (which
    // sorts before it) failed permanently.
    expect(calledCardIds).toEqual(["card-a", "card-b", "card-c"]);
    expect(result.succeeded).toEqual(["a", "c"]);
    expect(result.failures).toEqual([
      { id: "b", cardId: "card-b", error: "submit_review: no card_states row for card card-b / user u1", classification: "permanent" },
    ]);

    // Permanent failure is dropped from the queue entirely -- not retried forever.
    const remaining = await loadPendingReviews(storage);
    expect(remaining).toEqual([]);
  });

  it("classifies every submit_review exception message as permanent — completeness pass against the LIVE function, not ULM's original", async () => {
    // supabase/migrations/078_ulm_start_session_submit_review.sql, as extended by
    // 081 and 085 -- verified against pg_get_functiondef on the scratch DB,
    // 2026-09-01, not copied from ULM's original schema. "book for card % has been
    // deleted" (081's soft-delete guard) is the one message ULM's original list
    // never had -- see this suite's next test for why that specifically matters.
    const messages = [
      "submit_review: no authenticated user",
      "submit_review: rating must be 1..4",
      "submit_review: no card_states row for card abc / user xyz",
      "submit_review: book for card abc has been deleted",
      "submit_review: reps must increase by exactly 1 (was 2, proposed 4)",
      "submit_review: stability must be > 0 (proposed -1)",
      "submit_review: due_at must be in the future (proposed 2020-01-01T00:00:00Z)",
      "submit_review: state is required",
      "submit_review: illegal transition new -> new",
    ];
    for (const message of messages) {
      const storage = inMemoryStorage();
      await enqueuePendingReview(storage, pendingReview({ id: "x", cardId: "card-x" }));
      const { client } = rpcClient(() => ({ data: null, error: { message } }));
      const result = await replayPendingReviews(client, storage, "sess-1");
      expect(result.failures[0]?.classification, message).toBe("permanent");
    }
  });

  it("classifies a soft-deleted book's card (081's guard) as permanent, not transient — the message ULM's classifier never had to cover", async () => {
    // A naive port of ULM's isPermanentFailure list would let this fall through to
    // the transient default and retry MAX_TRANSIENT_ATTEMPTS times against a book
    // that stays deleted -- the exact poison-pill bug this file exists to prevent,
    // reintroduced by porting from a stale (pre-081) source.
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "x", cardId: "card-x" }));
    const { client } = rpcClient(() => ({
      data: null,
      error: { message: "submit_review: book for card card-x has been deleted" },
    }));
    const result = await replayPendingReviews(client, storage, "sess-1");
    expect(result.failures[0]?.classification).toBe("permanent");
    expect(await loadPendingReviews(storage)).toEqual([]); // dropped, not retried forever
  });

  it("recovers a lost response: reps-mismatch + a matching reviews row is treated as succeeded, not a failure", async () => {
    // Found by ow9rlnds's adversarial review, 2026-09-01: an RPC call that
    // actually succeeded server-side but whose response was lost (network drop
    // right after commit) gets retried and correctly fails the reps+1 check --
    // this proves it's then correctly recognized as already-landed, not shown
    // to the user as a real failure.
    const storage = inMemoryStorage();
    await enqueuePendingReview(
      storage,
      pendingReview({ id: "x", cardId: "card-x", rating: 3, elapsedMs: 4000, confidence: "sure", answeredText: "my answer" }),
    );
    const { client } = rpcClient(
      () => ({ data: null, error: { message: "submit_review: reps must increase by exactly 1 (was 1, proposed 2)" } }),
      (cardId) =>
        cardId === "card-x" ? { rating: 3, confidence: "sure", elapsed_ms: 4000, answered_text: "my answer" } : null,
    );
    const result = await replayPendingReviews(client, storage, "sess-1");

    expect(result.succeeded).toEqual(["x"]);
    expect(result.recoveredLostResponses).toEqual(["x"]);
    expect(result.failures).toEqual([]); // not surfaced to the user as a failure
    expect(await loadPendingReviews(storage)).toEqual([]); // removed from the queue, like a real success
  });

  it("does NOT recover when the reps-mismatch has no matching reviews row (genuine conflict, not a lost response)", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "x", cardId: "card-x" }));
    const { client } = rpcClient(
      () => ({ data: null, error: { message: "submit_review: reps must increase by exactly 1 (was 1, proposed 2)" } }),
      () => null, // no reviews row at all for this card
    );
    const result = await replayPendingReviews(client, storage, "sess-1");

    expect(result.succeeded).toEqual([]);
    expect(result.recoveredLostResponses).toEqual([]);
    expect(result.failures[0]?.classification).toBe("permanent"); // falls through to the normal path
  });

  it("does NOT recover when a reviews row exists for the card but doesn't match this item (a DIFFERENT review landed, not this one)", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "x", cardId: "card-x", rating: 3, elapsedMs: 4000 }));
    const { client } = rpcClient(
      () => ({ data: null, error: { message: "submit_review: reps must increase by exactly 1 (was 1, proposed 2)" } }),
      // Same card, but a different rating -- a genuinely different review, not this queued item.
      (cardId) => (cardId === "card-x" ? { rating: 4, confidence: null, elapsed_ms: 9999, answered_text: "someone else's answer" } : null),
    );
    const result = await replayPendingReviews(client, storage, "sess-1");

    expect(result.succeeded).toEqual([]);
    expect(result.recoveredLostResponses).toEqual([]);
    expect(result.failures[0]?.classification).toBe("permanent");
  });

  it("a recovered lost-response item does NOT block a later item for the same card", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(
      storage,
      pendingReview({ id: "a", cardId: "card-a", rating: 3, elapsedMs: 4000, confidence: null, answeredText: "answer-a" }),
    );
    await enqueuePendingReview(storage, pendingReview({ id: "b", cardId: "card-a", rating: 4, elapsedMs: 2000 }));

    const { client, calledCardIds } = rpcClient(
      (cardId) =>
        cardId === "card-a" && calledCardIds.filter((c) => c === "card-a").length === 1
          ? { data: null, error: { message: "submit_review: reps must increase by exactly 1 (was 1, proposed 2)" } }
          : { data: { id: `review-for-${cardId}` }, error: null },
      (cardId) =>
        cardId === "card-a" ? { rating: 3, confidence: null, elapsed_ms: 4000, answered_text: "answer-a" } : null,
    );
    const result = await replayPendingReviews(client, storage, "sess-1");

    // Both items for card-a are attempted -- "a" is recovered (verified already
    // applied), and "b" is NOT blocked behind it, unlike a real transient/permanent
    // failure which would block same-card items still in this pass.
    expect(calledCardIds).toEqual(["card-a", "card-a"]);
    expect(result.recoveredLostResponses).toEqual(["a"]);
    expect(result.succeeded).toEqual(["a", "b"]);
  });

  it("classifies a revoked/expired session (PGRST301) as permanent, not transient — L6 §3 finding, ported from ULM", async () => {
    // PostgREST rejects an invalid bearer token BEFORE the RPC ever runs --
    // auth.uid() is never evaluated, so none of submit_review's own exception
    // strings can ever appear. The structured code for this is PGRST301.
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "x", cardId: "card-x" }));
    const { client } = rpcClient(() => ({ data: null, error: { message: "JWT cryptographic operation failed", code: "PGRST301" } }));
    const result = await replayPendingReviews(client, storage, "sess-1");
    expect(result.failures[0]?.classification).toBe("permanent");
  });

  it("TRANSIENT failure: stays queued for retry, and blocks only LATER items for the SAME card, never a different card", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a1", cardId: "card-a" }));
    await enqueuePendingReview(storage, pendingReview({ id: "a2", cardId: "card-a" })); // same card, queued after a1
    await enqueuePendingReview(storage, pendingReview({ id: "b", cardId: "card-b" })); // different card

    const { client, calledCardIds } = rpcClient((cardId) =>
      cardId === "card-a"
        ? { data: null, error: { message: "unexpected hiccup in the function" } } // transient but not an outage: it counts a try
        : { data: { id: `review-for-${cardId}` }, error: null },
    );

    const result = await replayPendingReviews(client, storage, "sess-1");

    // a2 is never even attempted (would violate reps+1 ordering behind a1's failure);
    // b IS attempted and succeeds, because it has no ordering relationship to card-a.
    expect(calledCardIds).toEqual(["card-a", "card-b"]);
    expect(result.succeeded).toEqual(["b"]);
    expect(result.failures).toEqual([
      { id: "a1", cardId: "card-a", error: "unexpected hiccup in the function", classification: "transient-retrying" },
    ]);

    const remaining = await loadPendingReviews(storage);
    expect(remaining.map((r) => r.id)).toEqual(["a1", "a2"]); // both still queued, in original order
    expect(remaining.find((r) => r.id === "a1")?.attempts).toBe(1);
  });

  it("a transient failure becomes a dead letter after MAX_TRANSIENT_ATTEMPTS and stops blocking its card", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));

    // an error nobody recognises (not an outage, not a known permanent one): retried a few times, then dropped, so a poison pill cannot stay for ever
    const { client } = rpcClient(() => ({ data: null, error: { message: "something odd happened in the function" } }));

    let last;
    for (let i = 0; i < 5; i++) {
      last = await replayPendingReviews(client, storage, "sess-1");
    }

    expect(last!.failures[0]?.classification).toBe("transient-exhausted");
    expect(await loadPendingReviews(storage)).toEqual([]); // dead-lettered, not retried forever
  });

  it("a thrown exception (e.g. fetch itself rejecting) is treated as transient, not permanent", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));

    const rpc = vi.fn(async () => {
      throw new Error("network request failed");
    });
    const client = { rpc } as unknown as ReturnType<typeof createClient>;

    const result = await replayPendingReviews(client, storage, "sess-1");
    expect(result.failures[0]?.classification).toBe("transient-retrying");
    const remaining = await loadPendingReviews(storage);
    expect(remaining).toHaveLength(1); // still queued, worth retrying
  });
});

describe("replayPendingReviews runs one at a time and never loses an answer added meanwhile (15d point 6)", () => {
  /** An rpc whose first call stays open until released: the situation after a send that got no answer. */
  function slowClient() {
    const releases: (() => void)[] = [];
    const calledCardIds: string[] = [];
    const rpc = vi.fn(
      (_fn: string, args: { p_card_id: string }) =>
        new Promise<{ data: unknown; error: null }>((resolve) => {
          calledCardIds.push(args.p_card_id);
          releases.push(() => resolve({ data: null, error: null }));
        }),
    );
    return { client: { rpc } as unknown as ReturnType<typeof createClient>, releases, calledCardIds, rpc };
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("an answer queued while a replay is in the middle of sending is still queued when that replay ends", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "first", cardId: "card-1" }));
    const { client, releases } = slowClient();
    const running = replayPendingReviews(client, storage, "sess");
    await tick();
    await enqueuePendingReview(storage, pendingReview({ id: "later", cardId: "card-2" })); // added while the first is being sent
    releases[0]!(); // the first send ends
    await tick();
    // the run goes on to the late answer (it must not be thrown away with the old copy of the queue) ...
    expect(releases.length).toBe(2);
    releases[1]!();
    const result = await running;
    expect(result.succeeded.sort()).toEqual(["first", "later"]);
    expect(await loadPendingReviews(storage)).toEqual([]);
  });

  it("an answer queued during a run is kept even when that run fails every send", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "first", cardId: "card-1" }));
    let first = true;
    const rpc = vi.fn(async (_fn: string, _args: { p_card_id: string }) => {
      if (first) {
        first = false;
        await enqueuePendingReview(storage, pendingReview({ id: "late", cardId: "card-9" }));
      }
      return { data: null, error: { message: "network down" } };
    });
    await replayPendingReviews({ rpc } as unknown as ReturnType<typeof createClient>, storage, "sess");
    const left = (await loadPendingReviews(storage)).map((r) => r.id).sort();
    expect(left).toEqual(["first", "late"]);
  });

  it("an answer that failed in the first pass is not sent AGAIN by the pass that picks up a late answer (one send per run, one retry count)", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "first", cardId: "card-1" }));
    const sends: string[] = [];
    const rpc = vi.fn(async (_fn: string, args: { p_card_id: string }) => {
      sends.push(args.p_card_id);
      if (args.p_card_id === "card-1" && sends.length === 1) await enqueuePendingReview(storage, pendingReview({ id: "late", cardId: "card-2" }));
      return args.p_card_id === "card-1" ? { data: null, error: { message: "network down" } } : { data: null, error: null };
    });
    await replayPendingReviews({ rpc } as unknown as ReturnType<typeof createClient>, storage, "sess");
    expect(sends).toEqual(["card-1", "card-2"]); // card-1 was not tried a second time in the same run
    const left = await loadPendingReviews(storage);
    expect(left.map((r) => [r.id, r.attempts])).toEqual([["first", 1]]);
  });

  it("two overlapping replays send each answer once (the second joins the first, it does not send it again)", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-1" }));
    const { client, releases, calledCardIds } = slowClient();
    const one = replayPendingReviews(client, storage, "sess");
    await tick();
    const two = replayPendingReviews(client, storage, "sess");
    await tick();
    expect(calledCardIds).toEqual(["card-1"]); // still one send
    releases[0]!();
    const [r1, r2] = await Promise.all([one, two]);
    expect(calledCardIds).toEqual(["card-1"]);
    expect(r1.succeeded).toEqual(["a"]);
    expect(r2.succeeded).toEqual(["a"]);
    expect(await loadPendingReviews(storage)).toEqual([]);
  });

  it("a replay that starts after the earlier one finished runs normally", async () => {
    const storage = inMemoryStorage();
    const { client } = rpcClient(() => ({ data: null, error: null }));
    await enqueuePendingReview(storage, pendingReview({ id: "a" }));
    await replayPendingReviews(client, storage, "s");
    await enqueuePendingReview(storage, pendingReview({ id: "b", cardId: "card-2" }));
    const r = await replayPendingReviews(client, storage, "s");
    expect(r.succeeded).toEqual(["b"]);
  });

  it("only what a run handled is removed: an item it retried keeps its count, an item it did not see stays untouched", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "x", cardId: "card-1" }));
    const { client } = rpcClient(() => ({ data: null, error: { message: "network down" } }));
    await replayPendingReviews(client, storage, "s");
    const left = await loadPendingReviews(storage);
    expect(left.map((r) => [r.id, r.attempts])).toEqual([["x", 1]]);
  });
describe("15h: an outage never throws an answer away", () => {
  const OUTAGE_ERRORS: [string, { message: string; code?: string }, number | undefined][] = [
    ["a 503 text", { message: "503 Service Unavailable" }, undefined],
    ["a network failure", { message: "TypeError: Failed to fetch" }, undefined],
    ["a gateway timeout text", { message: "504 Gateway Timeout" }, undefined],
    ["a bad gateway text", { message: "Bad Gateway" }, undefined],
    ["an aborted call", { message: "AbortError: signal is aborted without reason" }, undefined],
    ["a status of 0 (no answer at all)", { message: "unknown" }, 0],
    ["a status of 503", { message: "oops" }, 503],
    ["a status of 502", { message: "oops" }, 502],
    ["a status of 504", { message: "oops" }, 504],
  ];

  it.each(OUTAGE_ERRORS)("%s: after 30 passes the answer is still queued, not counted against it, and still 'waiting'", async (_name, error, status) => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));
    const rpc = vi.fn(async () => ({ data: null, error, status }));
    const client = { rpc } as unknown as ReturnType<typeof createClient>;
    let last;
    for (let i = 0; i < 30; i++) last = await replayPendingReviews(client, storage, "sess-1");
    expect(last!.failures.map((f) => f.classification)).toEqual(["transient-retrying"]);
    const left = await loadPendingReviews(storage);
    expect(left.map((r) => r.id)).toEqual(["a"]);
    expect(left[0]!.attempts ?? 0).toBe(0);
  });

  it("a thrown network failure is an outage too: kept for good", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));
    const rpc = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const client = { rpc } as unknown as ReturnType<typeof createClient>;
    for (let i = 0; i < 12; i++) await replayPendingReviews(client, storage, "sess-1");
    expect((await loadPendingReviews(storage)).map((r) => r.id)).toEqual(["a"]);
  });

  it("when ULM answers again the answer is saved exactly ONCE, and nothing is sent after that", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));
    let up = false;
    const rpc = vi.fn(async () => (up ? { data: { id: "r" }, error: null, status: 200 } : { data: null, error: { message: "Failed to fetch" }, status: 0 }));
    const client = { rpc } as unknown as ReturnType<typeof createClient>;
    for (let i = 0; i < 10; i++) await replayPendingReviews(client, storage, "sess-1");
    up = true;
    const back = await replayPendingReviews(client, storage, "sess-1");
    expect(back.succeeded).toEqual(["a"]);
    const sentWhileUp = rpc.mock.calls.length;
    await replayPendingReviews(client, storage, "sess-1");
    await replayPendingReviews(client, storage, "sess-1");
    expect(rpc.mock.calls.length).toBe(sentWhileUp); // an answer that landed is never sent again
    expect(await loadPendingReviews(storage)).toEqual([]);
  });

  it("an outage still keeps the card's later answers in order behind it (nothing is sent out of order)", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a1", cardId: "card-a" }));
    await enqueuePendingReview(storage, pendingReview({ id: "a2", cardId: "card-a" }));
    const rpc = vi.fn(async () => ({ data: null, error: { message: "Failed to fetch" }, status: 0 }));
    const client = { rpc } as unknown as ReturnType<typeof createClient>;
    for (let i = 0; i < 8; i++) await replayPendingReviews(client, storage, "sess-1");
    expect((await loadPendingReviews(storage)).map((r) => r.id)).toEqual(["a1", "a2"]);
    expect(rpc).toHaveBeenCalledTimes(8); // only the first of the card is tried each pass
  });

  it("a recognised permanent error is still dropped at once, outage wording or not elsewhere in the text", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));
    const rpc = vi.fn(async () => ({ data: null, error: { message: "submit_review: rating must be 1..4" }, status: 400 }));
    const client = { rpc } as unknown as ReturnType<typeof createClient>;
    const r = await replayPendingReviews(client, storage, "sess-1");
    expect(r.failures[0]?.classification).toBe("permanent");
    expect(await loadPendingReviews(storage)).toEqual([]);
  });

  it("an unknown error that comes with a plain 500 still counts toward giving up (only outage statuses are exempt)", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));
    const rpc = vi.fn(async () => ({ data: null, error: { message: "internal error in the function" }, status: 500 }));
    const client = { rpc } as unknown as ReturnType<typeof createClient>;
    let last;
    for (let i = 0; i < 5; i++) last = await replayPendingReviews(client, storage, "sess-1");
    expect(last!.failures[0]?.classification).toBe("transient-exhausted");
  });

  it("a permanent error is dropped even when its text also has outage wording (a refusal is never kept for ever)", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));
    const rpc = vi.fn(async () => ({ data: null, error: { message: "submit_review: rating must be 1..4 (network error while checking)" }, status: 400 }));
    const client = { rpc } as unknown as ReturnType<typeof createClient>;
    const r = await replayPendingReviews(client, storage, "sess-1");
    expect(r.failures[0]?.classification).toBe("permanent");
    expect(await loadPendingReviews(storage)).toEqual([]);
  });

  it("an answer that an older build already counted past the limit is still kept during an outage", async () => {
    const storage = inMemoryStorage();
    await enqueuePendingReview(storage, pendingReview({ id: "a", cardId: "card-a" }));
    const stored = JSON.parse((await storage.getItem("self-mastery.session.offline-review-queue.v1"))!);
    stored[0].attempts = 9;
    await storage.setItem("self-mastery.session.offline-review-queue.v1", JSON.stringify(stored));
    const rpc = vi.fn(async () => ({ data: null, error: { message: "Failed to fetch" }, status: 0 }));
    const client = { rpc } as unknown as ReturnType<typeof createClient>;
    const r = await replayPendingReviews(client, storage, "sess-1");
    expect(r.failures[0]?.classification).toBe("transient-retrying");
    expect((await loadPendingReviews(storage)).map((x) => x.id)).toEqual(["a"]);
  });
});
});
