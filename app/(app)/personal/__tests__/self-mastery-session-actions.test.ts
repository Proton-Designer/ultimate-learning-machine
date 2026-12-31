import { beforeEach, describe, expect, it, vi } from "vitest";

// submitCardReview (build-session.ts) looks
// up the caller's own tuned FSRS weights on every call -- mocked here so
// these tests (which exercise gradeCard's own orchestration,
// not the tuning lookup) don't need a real `.from("fsrs_user_parameters")`
// response on every fake client below. lib/self-mastery/__tests__/
// fsrs-tuning.test.ts covers getUserFsrsWeights itself.
vi.mock("@/lib/self-mastery/fsrs-tuning", () => ({
  getUserFsrsWeights: vi.fn(async () => undefined),
}));

function makeChain(resolvedValue: { data: unknown; error: { message: string } | null; count?: number | null } = { data: null, error: null }) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "neq", "gte", "lt", "lte", "is", "order", "limit", "in", "or", "range"]) {
    chain[method] = vi.fn(() => chain);
  }
  chain.maybeSingle = vi.fn(async () => resolvedValue);
  chain.single = vi.fn(async () => resolvedValue);
  chain.then = (resolve: (v: typeof resolvedValue) => void) => resolve(resolvedValue);
  return chain as {
    select: ReturnType<typeof vi.fn>;
    eq: ReturnType<typeof vi.fn>;
    neq: ReturnType<typeof vi.fn>;
    gte: ReturnType<typeof vi.fn>;
    lt: ReturnType<typeof vi.fn>;
    lte: ReturnType<typeof vi.fn>;
    is: ReturnType<typeof vi.fn>;
    order: ReturnType<typeof vi.fn>;
    limit: ReturnType<typeof vi.fn>;
    in: ReturnType<typeof vi.fn>;
    maybeSingle: ReturnType<typeof vi.fn>;
    single: ReturnType<typeof vi.fn>;
  };
}

const getClaimsMock = vi.fn(async (): Promise<{ data: { claims: { sub: string } } | null; error: null }> => ({
  data: { claims: { sub: "user-1" } },
  error: null,
}));
const rpcMock = vi.fn(
  async (_fn: string, _args?: Record<string, unknown>): Promise<{ data: unknown; error: null }> => ({
    data: null,
    error: null,
  })
);
let fromImpl: (table: string) => ReturnType<typeof makeChain>;
const fromMock = vi.fn((table: string) => fromImpl(table));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getClaims: getClaimsMock }, from: fromMock, rpc: rpcMock })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// the training track is a book apart; its own tests are in lib/self-mastery/training. Here nobody has one unless a test says so.
const trainingIds = vi.hoisted(() => vi.fn(async (): Promise<string[]> => []));
vi.mock("@/lib/self-mastery/training/store", () => ({ trainingBookIds: trainingIds, loadTrainingCards: vi.fn() }));

describe("Session actions", () => {
  beforeEach(() => {
    getClaimsMock.mockClear();
    fromMock.mockClear();
    rpcMock.mockClear();
  });

  describe("getDueSummary", () => {
    it("returns null for an unauthenticated caller, never throws", async () => {
      getClaimsMock.mockResolvedValueOnce({ data: null, error: null });
      const { getDueSummary } = await import("../self-mastery-session-actions");

      await expect(getDueSummary()).resolves.toBeNull();
      expect(fromMock).not.toHaveBeenCalled();
    });

    it("returns zero without querying user_settings when nothing is due and nothing is new, and hasBooks:false when the user has zero books at all", async () => {
      const dueChain = makeChain({ data: null, error: null, count: 0 });
      const newChain = makeChain({ data: null, error: null, count: 0 });
      const booksChain = makeChain({ data: null, error: null, count: 0 });
      let cardStatesCall = 0;
      fromImpl = (table) => {
        if (table === "card_states") {
          cardStatesCall += 1;
          return cardStatesCall === 1 ? dueChain : newChain;
        }
        if (table === "books") return booksChain;
        throw new Error(`unexpected table: ${table}`);
      };
      const { getDueSummary } = await import("../self-mastery-session-actions");

      const result = await getDueSummary();

      // ONB item 11: zero due, zero new, AND zero books is now always a
      // genuine empty state (no book ever added) -- not the R7-era failure
      // signal it used to be, since there's no more automatic starter-deck
      // seed to fail. Still must not read identically to "genuinely caught
      // up" (which always has at least one book) -- see hasBooks below.
      expect(result).toEqual({ dueCount: 0, newCount: 0, sessionDueCount: 0, sessionNewCount: 0, newAllowanceSpent: false, estimatedMinutes: 0, hasBooks: false });
      expect(fromMock).not.toHaveBeenCalledWith("user_settings");
    });

    it("a book count that can't be read is not 'no books' (the card counts were read, so 'no cards due' stays true)", async () => {
      const cards = makeChain({ data: null, error: null, count: 0 });
      const booksChain = makeChain({ data: null, error: { message: "db down" }, count: null });
      fromImpl = (table) => (table === "books" ? booksChain : cards);
      const { getDueSummary } = await import("../self-mastery-session-actions");

      await expect(getDueSummary()).resolves.toMatchObject({ dueCount: 0, newCount: 0, hasBooks: true });
    });

    it("hasBooks:true when nothing is due/new but the user has at least one book -- a genuinely caught-up deck, not an empty library", async () => {
      const dueChain = makeChain({ data: null, error: null, count: 0 });
      const newChain = makeChain({ data: null, error: null, count: 0 });
      const booksChain = makeChain({ data: null, error: null, count: 1 });
      let cardStatesCall = 0;
      fromImpl = (table) => {
        if (table === "card_states") {
          cardStatesCall += 1;
          return cardStatesCall === 1 ? dueChain : newChain;
        }
        if (table === "books") return booksChain;
        throw new Error(`unexpected table: ${table}`);
      };
      const { getDueSummary } = await import("../self-mastery-session-actions");

      const result = await getDueSummary();

      expect(result).toEqual({ dueCount: 0, newCount: 0, sessionDueCount: 0, sessionNewCount: 0, newAllowanceSpent: false, estimatedMinutes: 0, hasBooks: true });
    });

    it("leaves a scenario question that must still wait out of the new cards it offers (card F2)", async () => {
      const waiting = [{ card_id: "s1", cards: { lesson_id: "L1" } }];
      const chains = [
        makeChain({ data: null, error: null, count: 0 }), // due
        makeChain({ data: null, error: null, count: 3 }), // all new
        makeChain({ data: waiting as never, error: null }), // new scenario cards
        makeChain({ data: [{ card_id: "r1", cards: { lesson_id: "L1" } }] as never, error: null }), // recall and why not yet passed
      ];
      let cardStatesCall = 0;
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        user_settings: makeChain({ data: null, error: null }),
        reviews: makeChain({ data: [], error: null, count: 0 } as never),
        profiles: makeChain({ data: { timezone: "UTC" }, error: null }),
      };
      fromImpl = (table) => (table === "card_states" ? chains[cardStatesCall++]! : tables[table]!);
      const { getDueSummary } = await import("../self-mastery-session-actions");

      expect(await getDueSummary()).toMatchObject({ newCount: 2, sessionNewCount: 2 });
    });

    it("estimates minutes from the cards the session will take at the session's own pace, not from session_target_minutes", async () => {
      const dueChain = makeChain({ data: null, error: null, count: 12 });
      const newChain = makeChain({ data: null, error: null, count: 4 });
      let cardStatesCall = 0;
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        user_settings: makeChain({ data: { session_target_minutes: 15 }, error: null }),
        reviews: makeChain({ data: [], error: null }),
        profiles: makeChain({ data: { timezone: "America/Chicago" }, error: null }),
      };
      fromImpl = (table) => {
        if (table === "card_states") {
          cardStatesCall += 1;
          return cardStatesCall === 1 ? dueChain : newChain;
        }
        return tables[table];
      };
      const { getDueSummary } = await import("../self-mastery-session-actions");

      const result = await getDueSummary();

      // capacity 45 at the seed 20s/card: all 12 due + the 4 new that exist (limit 5) = 16 cards = 320s -> 6 min, not the 15-minute target
      expect(result).toEqual({ dueCount: 12, newCount: 4, sessionDueCount: 12, sessionNewCount: 4, newAllowanceSpent: false, estimatedMinutes: 6, hasBooks: true });
    });

    it("leaves the training track out of every count: it has a session of its own", async () => {
      trainingIds.mockResolvedValueOnce(["track-1"]);
      const chains = { card_states: makeChain({ data: [], error: null, count: 3 }), reviews: makeChain({ data: [], error: null, count: 0 }), user_settings: makeChain({ data: null, error: null }), profiles: makeChain({ data: { timezone: "UTC" }, error: null }) };
      const without = { card_states: vi.fn(() => chains.card_states), reviews: vi.fn(() => chains.reviews) };
      Object.assign(chains.card_states, { not: without.card_states });
      Object.assign(chains.reviews, { not: without.reviews });
      fromImpl = (table) => chains[table as keyof typeof chains];
      const { getDueSummary } = await import("../self-mastery-session-actions");
      await getDueSummary();
      // due, new, and the scenario questions still waiting; then the new cards begun today
      expect(without.card_states.mock.calls).toEqual(Array(3).fill(["book_id", "in", "(track-1)"]));
      expect(without.reviews.mock.calls).toEqual([["book_id", "in", "(track-1)"]]);
    });

    it("falls back to the column defaults (12 min, 5 new) when no user_settings row exists yet", async () => {
      const dueChain = makeChain({ data: null, error: null, count: 3 });
      const newChain = makeChain({ data: null, error: null, count: 0 });
      let cardStatesCall = 0;
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        user_settings: makeChain({ data: null, error: null }),
        reviews: makeChain({ data: [], error: null }),
        profiles: makeChain({ data: { timezone: "America/Chicago" }, error: null }),
      };
      fromImpl = (table) => {
        if (table === "card_states") {
          cardStatesCall += 1;
          return cardStatesCall === 1 ? dueChain : newChain;
        }
        return tables[table];
      };
      const { getDueSummary } = await import("../self-mastery-session-actions");

      const result = await getDueSummary();

      expect(result).toEqual({ dueCount: 3, newCount: 0, sessionDueCount: 3, sessionNewCount: 0, newAllowanceSpent: false, estimatedMinutes: 1, hasBooks: true });
    });

    it("with no user_settings row, the session holds 12 minutes of cards: 36 at the seed 20s each", async () => {
      const dueChain = makeChain({ data: null, error: null, count: 100 });
      const newChain = makeChain({ data: null, error: null, count: 0 });
      let cardStatesCall = 0;
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        user_settings: makeChain({ data: null, error: null }),
        reviews: makeChain({ data: [], error: null }),
        profiles: makeChain({ data: { timezone: "America/Chicago" }, error: null }),
      };
      fromImpl = (table) => {
        if (table === "card_states") {
          cardStatesCall += 1;
          return cardStatesCall === 1 ? dueChain : newChain;
        }
        return tables[table];
      };
      const { getDueSummary } = await import("../self-mastery-session-actions");

      const result = await getDueSummary();

      expect(result).toEqual({ dueCount: 100, newCount: 0, sessionDueCount: 36, sessionNewCount: 0, newAllowanceSpent: false, estimatedMinutes: 12, hasBooks: true });
    });

    it("shows a fresh deck's never-reviewed cards even when dueCount is 0 -- day one, not caught up", async () => {
      const dueChain = makeChain({ data: null, error: null, count: 0 });
      const newChain = makeChain({ data: null, error: null, count: 12 });
      let cardStatesCall = 0;
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        user_settings: makeChain({ data: { session_target_minutes: 8 }, error: null }),
        reviews: makeChain({ data: [], error: null }),
        profiles: makeChain({ data: { timezone: "America/Chicago" }, error: null }),
      };
      fromImpl = (table) => {
        if (table === "card_states") {
          cardStatesCall += 1;
          return cardStatesCall === 1 ? dueChain : newChain;
        }
        return tables[table];
      };
      const { getDueSummary } = await import("../self-mastery-session-actions");

      const result = await getDueSummary();

      // 12 never-reviewed cards but the default new-card limit is 5: the session takes 5 (100s -> 2 min)
      expect(result).toEqual({ dueCount: 0, newCount: 12, sessionDueCount: 0, sessionNewCount: 5, newAllowanceSpent: false, estimatedMinutes: 2, hasBooks: true });
    });

    it("222 new cards after one book: the session takes daily_new_limit of them, paced by the person's own median", async () => {
      const dueChain = makeChain({ data: null, error: null, count: 0 });
      const newChain = makeChain({ data: null, error: null, count: 222 });
      let cardStatesCall = 0;
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        user_settings: makeChain({ data: { session_target_minutes: 8, daily_new_limit: 5 }, error: null }),
        reviews: makeChain({ data: [{ elapsed_ms: 30_000 }, { elapsed_ms: 30_000 }, { elapsed_ms: 30_000 }], error: null }),
        profiles: makeChain({ data: { timezone: "America/Chicago" }, error: null }),
      };
      fromImpl = (table) => {
        if (table === "card_states") {
          cardStatesCall += 1;
          return cardStatesCall === 1 ? dueChain : newChain;
        }
        return tables[table];
      };
      const { getDueSummary } = await import("../self-mastery-session-actions");

      const result = await getDueSummary();

      expect(result).toEqual({ dueCount: 0, newCount: 222, sessionDueCount: 0, sessionNewCount: 5, newAllowanceSpent: false, estimatedMinutes: 3, hasBooks: true }); // 5 x 30s = 150s
    });

    it("the day's new-card allowance is per DAY: 5 of 5 already introduced -> the card offers no new cards and says the allowance is spent", async () => {
      const dueChain = makeChain({ data: null, error: null, count: 0 });
      const newChain = makeChain({ data: null, error: null, count: 217 });
      let cardStatesCall = 0;
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        user_settings: makeChain({ data: { session_target_minutes: 8, daily_new_limit: 5 }, error: null }),
        // elapsed_ms history (data) and the 'introduced today' head count (count) come off the same table
        reviews: makeChain({ data: [], error: null, count: 5 }),
        profiles: makeChain({ data: { timezone: "America/Chicago" }, error: null }),
      };
      fromImpl = (table) => {
        if (table === "card_states") {
          cardStatesCall += 1;
          return cardStatesCall === 1 ? dueChain : newChain;
        }
        return tables[table];
      };
      const { getDueSummary } = await import("../self-mastery-session-actions");

      const result = await getDueSummary();

      expect(result).toEqual({ dueCount: 0, newCount: 217, sessionDueCount: 0, sessionNewCount: 0, newAllowanceSpent: true, estimatedMinutes: 0, hasBooks: true });
      expect(tables.reviews.eq).toHaveBeenCalledWith("state_before", "new");
    });
  });

  describe("gradeCard", () => {
    it("fetches current card_states first, then submits the review with confidence passed through", async () => {
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        card_states: makeChain({ data: null, error: null }), // no prior state -> new card
        // gradeCard now loads the caller's own desired_retention rather than
        // letting the scheduler silently fall back to 0.9.
        user_settings: makeChain({
          data: { session_target_minutes: 10, daily_new_limit: 5, ai_grading_enabled: false, desired_retention: 0.9 },
          error: null,
        }),
      };
      fromImpl = (table) => tables[table];
      rpcMock.mockImplementationOnce(async () => ({ data: { id: "review-1" }, error: null }));
      const { gradeCard } = await import("../self-mastery-session-actions");

      await gradeCard({
        cardId: "c1",
        sessionId: "sess-1",
        rating: 3,
        elapsedMs: 4000,
        answeredText: "my answer",
        confidence: "think_so",
      });

      expect(rpcMock).toHaveBeenCalledWith(
        "submit_review",
        expect.objectContaining({ p_card_id: "c1", p_confidence: "think_so", p_answered_text: "my answer" })
      );
    });
  });

  describe("finishSession", () => {
    it("computes dueTomorrow alongside complete_session's own result, and passes {} book strengths for a session that touched no book", async () => {
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        profiles: makeChain({ data: { timezone: "America/Chicago" }, error: null }),
        card_states: makeChain({ data: null, error: null, count: 5 }),
        reviews: makeChain({ data: [], error: null }),
        study_sessions: makeChain({ data: { study_methods: ["retrieval"] }, error: null }),
      };
      fromImpl = (table) => tables[table];
      rpcMock.mockImplementationOnce(async () => ({
        data: { current_streak: 2, longest_streak: 5, freezes_available: 1, total_reviews: 40, total_sessions: 10 },
        error: null,
      }));
      const { finishSession } = await import("../self-mastery-session-actions");

      const result = await finishSession("sess-1");

      expect(rpcMock).toHaveBeenCalledWith("complete_session", { p_session_id: "sess-1", p_book_strengths: {} });
      expect(result.dueTomorrow).toBe(5);
      expect(result.currentStreak).toBe(2);
    });

    it("15e P6: reports how many reviews this session holds (cardsReviewed), counted for THIS person and THIS session only", async () => {
      // the first read of `reviews` is the book strengths; the second is the count, on its own chain so its filters can be told apart
      const countChain = makeChain({ data: [], error: null, count: 7 });
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        profiles: makeChain({ data: { timezone: "America/Chicago" }, error: null }),
        card_states: makeChain({ data: null, error: null, count: 0 }),
        study_sessions: makeChain({ data: { study_methods: [] }, error: null }),
      };
      let reviewReads = 0;
      fromImpl = (table) => (table === "reviews" ? (++reviewReads === 1 ? makeChain({ data: [], error: null }) : countChain) : tables[table]);
      rpcMock.mockImplementationOnce(async () => ({ data: { current_streak: 1, longest_streak: 1, freezes_available: 0, total_reviews: 7, total_sessions: 1 }, error: null }));
      const { finishSession } = await import("../self-mastery-session-actions");
      const result = await finishSession("sess-1");
      expect(result.cardsReviewed).toBe(7);
      expect(countChain.select).toHaveBeenCalledWith("id", { count: "exact", head: true });
      expect(countChain.eq).toHaveBeenCalledWith("session_id", "sess-1");
      expect(countChain.eq).toHaveBeenCalledWith("user_id", expect.any(String));
    });

    it("15e P6: a failed count is 0 and does not fail the summary", async () => {
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        profiles: makeChain({ data: { timezone: "America/Chicago" }, error: null }),
        card_states: makeChain({ data: null, error: null, count: 0 }),
        study_sessions: makeChain({ data: { study_methods: [] }, error: null }),
      };
      // the first read of `reviews` is the book strengths (fine); the second is the count (fails)
      let reviewReads = 0;
      fromImpl = (table) => (table === "reviews" ? (++reviewReads === 1 ? makeChain({ data: [], error: null }) : makeChain({ data: null, error: { message: "boom" }, count: null })) : tables[table]);
      rpcMock.mockImplementationOnce(async () => ({ data: { current_streak: 1, longest_streak: 1, freezes_available: 0, total_reviews: 1, total_sessions: 1 }, error: null }));
      const { finishSession } = await import("../self-mastery-session-actions");
      const result = await finishSession("sess-1");
      expect(result.cardsReviewed).toBe(0);
      expect(result.currentStreak).toBe(1);
    });

    // study_methods is fetched alongside dueTomorrow/complete_session,
    // read-only, never fabricated beyond what study_sessions actually has.
    it("P3-03: passes through study_sessions.study_methods as studyMethods, unmodified", async () => {
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        profiles: makeChain({ data: { timezone: "America/Chicago" }, error: null }),
        card_states: makeChain({ data: null, error: null, count: 0 }),
        reviews: makeChain({ data: [], error: null }),
        study_sessions: makeChain({ data: { study_methods: ["retrieval", "interleave"] }, error: null }),
      };
      fromImpl = (table) => tables[table];
      rpcMock.mockImplementationOnce(async () => ({
        data: { current_streak: 1, longest_streak: 1, freezes_available: 2, total_reviews: 1, total_sessions: 1 },
        error: null,
      }));
      const { finishSession } = await import("../self-mastery-session-actions");

      const result = await finishSession("sess-1");

      expect(result.studyMethods).toEqual(["retrieval", "interleave"]);
    });

    it("P3-03: an empty study_methods array surfaces as empty, not fabricated", async () => {
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        profiles: makeChain({ data: { timezone: "America/Chicago" }, error: null }),
        card_states: makeChain({ data: null, error: null, count: 0 }),
        reviews: makeChain({ data: [], error: null }),
        study_sessions: makeChain({ data: { study_methods: [] }, error: null }),
      };
      fromImpl = (table) => tables[table];
      rpcMock.mockImplementationOnce(async () => ({
        data: { current_streak: 1, longest_streak: 1, freezes_available: 2, total_reviews: 1, total_sessions: 1 },
        error: null,
      }));
      const { finishSession } = await import("../self-mastery-session-actions");

      const result = await finishSession("sess-1");

      expect(result.studyMethods).toEqual([]);
    });

    it("P2-17: computes real per-book retrievability for a book this session touched and passes it as p_book_strengths", async () => {
      const now = new Date("2026-09-15T12:00:00Z");
      const tables: Record<string, ReturnType<typeof makeChain>> = {
        profiles: makeChain({ data: { timezone: "America/Chicago" }, error: null }),
        card_states: makeChain({
          data: [
            {
              card_id: "card-1",
              state: "review",
              stability: 50,
              difficulty: 3,
              due_at: now.toISOString(),
              reps: 3,
              lapses: 0,
              last_review_at: now.toISOString(),
              learning_steps: 0,
            },
          ],
          error: null,
          count: 0,
        }),
        reviews: makeChain({ data: [{ book_id: "book-1" }], error: null }),
        cards: makeChain({ data: [{ id: "card-1", book_id: "book-1" }], error: null }),
        study_sessions: makeChain({ data: { study_methods: ["retrieval"] }, error: null }),
      };
      fromImpl = (table) => tables[table];
      rpcMock.mockImplementationOnce(async () => ({
        data: { current_streak: 3, longest_streak: 5, freezes_available: 1, total_reviews: 41, total_sessions: 11 },
        error: null,
      }));
      const { finishSession } = await import("../self-mastery-session-actions");

      await finishSession("sess-1");

      expect(rpcMock).toHaveBeenCalledWith(
        "complete_session",
        expect.objectContaining({
          p_session_id: "sess-1",
          p_book_strengths: expect.objectContaining({ "book-1": expect.any(Number) }),
        })
      );
      const [, args] = rpcMock.mock.calls.find(([fn]) => fn === "complete_session")!;
      const strengths = (args as { p_book_strengths: Record<string, number> }).p_book_strengths;
      // A freshly-reviewed card (reps>0, recent last_review_at) reads well
      // above 0 -- the exact number is ts-fsrs's, not asserted here (that's
      // memory-strength.test.ts's job); this proves the real pipeline ran,
      // not a stubbed passthrough.
      expect(strengths["book-1"]).toBeGreaterThan(0);
    });
  });
});
