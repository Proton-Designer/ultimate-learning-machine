import { describe, expect, it, vi } from "vitest";
// P3-20: submitCardReview now looks up the caller's own
// tuned FSRS weights on every call -- mocked here so these tests (which
// exercise the RPC-submission behavior, not the tuning lookup) don't need
// a real `.from("fsrs_user_parameters")` chain on every fake client below.
// lib/self-mastery/__tests__/fsrs-tuning.test.ts covers getUserFsrsWeights
// itself.
vi.mock("@/lib/self-mastery/fsrs-tuning", () => ({
  getUserFsrsWeights: vi.fn(async () => undefined),
}));
import {
  hydrateQueueCards,
  fetchCardAnswer,
  fetchLessonContext,
  fetchDueCardDetail,
  startTodaysSession,
  submitCardReview,
  submitSelfExplanation,
  recordTeachBackUsage,
  countDueCards,
  countNewCards,
} from "../build-session";
import { buildTodaysSession } from "../build-session";
import { getUserFsrsWeights } from "@/lib/self-mastery/fsrs-tuning";
import { MAX_SESSION_MINUTES } from "../queue-limits";
import { cardRetrievability } from "@/lib/self-mastery/memory-strength";
import type { QueueEntry } from "../types";

function makeChain(resolvedValue: { data: unknown; error: null } = { data: null, error: null }) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "neq", "lte", "is", "in", "single", "insert", "update"]) {
    chain[method] = vi.fn(() => chain);
  }
  chain.then = (resolve: (v: typeof resolvedValue) => void) => resolve(resolvedValue);
  return chain as {
    select: ReturnType<typeof vi.fn>;
    eq: ReturnType<typeof vi.fn>;
    neq: ReturnType<typeof vi.fn>;
    lte: ReturnType<typeof vi.fn>;
    is: ReturnType<typeof vi.fn>;
    in: ReturnType<typeof vi.fn>;
    single: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
}

describe("the non-negotiable invariant: the answer must never reach the client before commit", () => {
  it("hydrateQueueCards' select() names id/lesson_id/prompt_type/prompt and NEVER answer", async () => {
    const chain = makeChain({ data: [{ id: "c1", lesson_id: "l1", prompt_type: "free_recall", prompt: "recall this" }], error: null });
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];
    const entries: QueueEntry[] = [{ cardId: "c1", bookId: "b1", queuePosition: 0, reason: "due" }];

    await hydrateQueueCards(client, entries);

    expect(client.from).toHaveBeenCalledWith("cards");
    const selectArg = chain.select.mock.calls[0]![0] as string;
    expect(selectArg).not.toMatch(/\banswer\b/);
    expect(selectArg).toBe("id, lesson_id, prompt_type, prompt");
  });

  it("fetchCardAnswer is the one function allowed to select answer, and only fires at reveal time (one card, by id)", async () => {
    const chain = makeChain({ data: { answer: "the real answer" }, error: null });
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];

    const answer = await fetchCardAnswer(client, "c1");

    expect(chain.select).toHaveBeenCalledWith("answer");
    expect(chain.eq).toHaveBeenCalledWith("id", "c1");
    expect(chain.single).toHaveBeenCalled();
    expect(answer).toBe("the real answer");
  });

  it("fetchLessonContext reads mechanism/action_template from lessons by id, only at reveal time (Boss ruling, R7 task 2)", async () => {
    const chain = makeChain({ data: { title: "The generation effect", mechanism: "why it works", action_template: "try this" }, error: null });
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];

    const context = await fetchLessonContext(client, "lesson-1");

    expect(client.from).toHaveBeenCalledWith("lessons");
    expect(chain.select).toHaveBeenCalledWith("title, mechanism, action_template");
    expect(chain.eq).toHaveBeenCalledWith("id", "lesson-1");
    expect(chain.single).toHaveBeenCalled();
    expect(context).toEqual({ mechanism: "why it works", actionTemplate: "try this", title: "The generation effect" });
  });

  it("fetchLessonContext maps a lesson missing both fields to nulls, not empty strings or omission", async () => {
    const chain = makeChain({ data: { mechanism: null, action_template: null }, error: null });
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];

    const context = await fetchLessonContext(client, "lesson-2");

    expect(context).toEqual({ mechanism: null, actionTemplate: null, title: null });
  });

  it("fetchDueCardDetail returns nulls when there are no due cards -- a fresh deck (real NEW cards) is a real candidate without this", async () => {
    const chain = makeChain({ data: [], error: null });
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];

    const detail = await fetchDueCardDetail(client, "user-1", new Date("2026-09-02T12:00:00Z"));

    expect(client.from).toHaveBeenCalledWith("card_states");
    expect(chain.eq).toHaveBeenCalledWith("user_id", "user-1");
    expect(chain.neq).toHaveBeenCalledWith("state", "new");
    expect(chain.lte).toHaveBeenCalledWith("due_at", "2026-09-02T12:00:00.000Z");
    expect(detail).toEqual({ earliestDueAt: null, lowestRetrievability: null });
  });

  it("fetchDueCardDetail picks the EARLIEST due_at (R19: 'a real deadline') and the LOWEST retrievability among due cards, real numbers not fabricated", async () => {
    const now = new Date("2026-09-02T12:00:00Z");
    // Row A: strong, recently reviewed -- high retrievability, due 1 day ago.
    const rowA = {
      stability: 30,
      difficulty: 5,
      due_at: "2026-09-01T12:00:00Z",
      reps: 5,
      lapses: 0,
      state: "review" as const,
      last_review_at: "2026-08-31T12:00:00Z",
      learning_steps: 0,
    };
    // Row B: weak, reviewed long ago -- low retrievability, due 3 days ago (EARLIER than A).
    const rowB = {
      stability: 2,
      difficulty: 5,
      due_at: "2026-08-30T12:00:00Z",
      reps: 3,
      lapses: 1,
      state: "review" as const,
      last_review_at: "2026-08-20T12:00:00Z",
      learning_steps: 0,
    };
    const chain = makeChain({ data: [rowA, rowB], error: null });
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];

    const detail = await fetchDueCardDetail(client, "user-1", now);

    // Computed via the exact same function this code calls -- never a
    // hand-guessed number that could silently drift from the real FSRS
    // curve.
    const retrievabilityA = cardRetrievability(
      { stability: rowA.stability, difficulty: rowA.difficulty, dueAt: rowA.due_at, reps: rowA.reps, lapses: rowA.lapses, state: rowA.state, lastReviewAt: rowA.last_review_at, learningSteps: rowA.learning_steps },
      now
    );
    const retrievabilityB = cardRetrievability(
      { stability: rowB.stability, difficulty: rowB.difficulty, dueAt: rowB.due_at, reps: rowB.reps, lapses: rowB.lapses, state: rowB.state, lastReviewAt: rowB.last_review_at, learningSteps: rowB.learning_steps },
      now
    );

    expect(detail.earliestDueAt).toBe(rowB.due_at); // rowB is due earlier (further in the past)
    expect(detail.lowestRetrievability).toBe(Math.min(retrievabilityA, retrievabilityB));
    expect(retrievabilityB).toBeLessThan(retrievabilityA); // sanity: the weak card really is lower
  });

  it("hydrateQueueCards THROWS (never silently shrinks) when a card vanished between the queue snapshot and this fetch", async () => {
    // Opus architect's red-team of #24 (2026-09): the previous behaviour here
    // was `if (!row) continue` -- a session that should have had N cards
    // quietly became one with fewer, with nothing in the UI or logs to say
    // why. Corrected to throw, verified here rather than merely asserted in
    // a comment.
    const chain = makeChain({ data: [], error: null }); // card no longer found
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];
    const entries: QueueEntry[] = [{ cardId: "gone", bookId: "b1", queuePosition: 0, reason: "due" }];

    await expect(hydrateQueueCards(client, entries)).rejects.toThrow(/refusing to silently shrink/);
  });

  it("hydrateQueueCards returns [] without querying at all for an empty entry list", async () => {
    const client = { from: vi.fn() } as unknown as Parameters<typeof hydrateQueueCards>[0];
    const result = await hydrateQueueCards(client, []);
    expect(result).toEqual([]);
    expect(client.from).not.toHaveBeenCalled();
  });
});

describe("startTodaysSession", () => {
  it("maps study_sessions' real column names, including ended_at", async () => {
    const rpc = vi.fn(async () => ({
      data: {
        id: "sess-1",
        user_id: "user-1",
        local_date: "2026-09-01",
        started_at: "2026-09-01T12:00:00Z",
        ended_at: null,
        cards_reviewed: 3,
        new_cards_introduced: 1,
      },
      error: null,
    }));
    const client = { rpc } as unknown as Parameters<typeof hydrateQueueCards>[0];

    const session = await startTodaysSession(client, "2026-09-01");

    expect(rpc).toHaveBeenCalledWith("start_session", { p_local_date: "2026-09-01" });
    expect(session).toEqual({
      id: "sess-1",
      userId: "user-1",
      localDate: "2026-09-01",
      startedAt: "2026-09-01T12:00:00Z",
      endedAt: null,
      cardsReviewed: 3,
      newCardsIntroduced: 1,
    });
  });
});

describe("submitCardReview", () => {
  it("passes confidence through, omitting it as undefined (not null) when not collected", async () => {
    const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => ({ data: { id: "review-1" }, error: null }));
    const client = { rpc } as unknown as Parameters<typeof hydrateQueueCards>[0];

    await submitCardReview(client, {
      userId: "user-1",
      currentState: null,
      cardId: "c1",
      sessionId: "sess-1",
      rating: 3,
      elapsedMs: 5000,
      answeredText: "my answer",
      aiFeedback: null,
      aiSuggestedRating: null,
      confidence: null,
      now: new Date("2026-09-01T12:00:00Z"),
    });

    const call = rpc.mock.calls[0]!;
    expect(call[0]).toBe("submit_review");
    const args = call[1] as Record<string, unknown>;
    expect(args.p_confidence).toBeUndefined();
    expect(args.p_card_id).toBe("c1");
    expect(args.p_answered_text).toBe("my answer");
  });

  it("passes a real confidence value straight through when collected", async () => {
    const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => ({ data: { id: "review-1" }, error: null }));
    const client = { rpc } as unknown as Parameters<typeof hydrateQueueCards>[0];

    await submitCardReview(client, {
      userId: "user-1",
      currentState: null,
      cardId: "c1",
      sessionId: "sess-1",
      rating: 4,
      elapsedMs: 1000,
      answeredText: "",
      aiFeedback: null,
      aiSuggestedRating: null,
      confidence: "sure",
      now: new Date("2026-09-01T12:00:00Z"),
    });

    const args = rpc.mock.calls[0]![1] as Record<string, unknown>;
    expect(args.p_confidence).toBe("sure");
  });

  it("an empty answered_text is submitted as-is, never blocked -- an honest 'I don't know' is legitimate", async () => {
    const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => ({ data: { id: "review-1" }, error: null }));
    const client = { rpc } as unknown as Parameters<typeof hydrateQueueCards>[0];

    await submitCardReview(client, {
      userId: "user-1",
      currentState: null,
      cardId: "c1",
      sessionId: "sess-1",
      rating: 1,
      elapsedMs: 500,
      answeredText: "",
      aiFeedback: null,
      aiSuggestedRating: null,
      confidence: null,
      now: new Date("2026-09-01T12:00:00Z"),
    });

    const args = rpc.mock.calls[0]![1] as Record<string, unknown>;
    expect(args.p_answered_text).toBe("");
  });
});

describe("countDueCards vs countNewCards -- the day-one distinction", () => {
  it("countDueCards excludes state='new' -- it filters neq('state', 'new')", async () => {
    const chain = makeChain();
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];

    await countDueCards(client, "user-1", new Date("2026-09-01T12:00:00Z"));

    expect(chain.eq).not.toHaveBeenCalledWith("state", "new");
  });

  it("countNewCards selects exactly state='new' -- the complement of countDueCards, not a re-derivation of it", async () => {
    const chain = makeChain();
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];

    await countNewCards(client, "user-1");

    expect(chain.eq).toHaveBeenCalledWith("state", "new");
  });
});

describe("the counts leave out what get_session_queue skips: cards of a hidden (deleted) book, paused (suspended) cards and cards of a hidden lesson", () => {
  // The session itself never serves these cards. If the numbers on the Review page and the library entry card counted
  // them, a person would see "3 due" and open an empty session.
  const NOW = new Date("2026-09-01T12:00:00Z");
  const readers: [string, (c: Parameters<typeof hydrateQueueCards>[0]) => Promise<unknown>][] = [
    ["countDueCards", (c) => countDueCards(c, "user-1", NOW)],
    ["countNewCards", (c) => countNewCards(c, "user-1")],
    ["fetchDueCardDetail", (c) => fetchDueCardDetail(c, "user-1", NOW)],
  ];

  it.each(readers)("%s joins the book and the card (inner) and keeps only a book with deleted_at null and a card with suspended_at null", async (_name, run) => {
    const chain = makeChain({ data: [], error: null });
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];

    await run(client);

    expect(client.from).toHaveBeenCalledWith("card_states");
    const columns = chain.select.mock.calls[0]![0] as string;
    expect(columns, "the select must join the book as an inner join, or a hidden book's rows would stay").toContain("books!inner(deleted_at)");
    expect(columns, "the select must join the card as an inner join, or a paused card's row would stay").toContain("cards!inner(suspended_at, lessons!inner(hidden_at))");
    expect(chain.is).toHaveBeenCalledWith("books.deleted_at", null);
    expect(chain.is).toHaveBeenCalledWith("cards.suspended_at", null);
    // and the cards of a lesson the person hid ("Not useful"), which get_session_queue leaves out too
    expect(chain.is).toHaveBeenCalledWith("cards.lessons.hidden_at", null);
  });

  it("hidden-book cards and paused cards are not counted: only rows the database returns after the filters are counted", async () => {
    // The fake database applies the filters it was given, like PostgREST would.
    const rows = [
      { state: "review", due: "2026-08-31T00:00:00Z", bookHidden: false, paused: false },
      { state: "review", due: "2026-08-31T00:00:00Z", bookHidden: true, paused: false },
      { state: "review", due: "2026-08-31T00:00:00Z", bookHidden: false, paused: true },
      { state: "new", due: null, bookHidden: false, paused: false },
      { state: "new", due: null, bookHidden: true, paused: false },
      { state: "new", due: null, bookHidden: false, paused: true },
      { state: "review", due: "2026-08-31T00:00:00Z", bookHidden: false, paused: false, lessonHidden: true },
      { state: "new", due: null, bookHidden: false, paused: false, lessonHidden: true },
    ];
    const makeClient = () => {
      const filters: ((r: (typeof rows)[number]) => boolean)[] = [];
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (col: string, v: unknown) => (col === "state" && filters.push((r) => r.state === v), chain),
        neq: (col: string, v: unknown) => (col === "state" && filters.push((r) => r.state !== v), chain),
        lte: (col: string, v: string) => (col === "due_at" && filters.push((r) => r.due !== null && r.due <= v), chain),
        is: (col: string, v: null) => {
          if (v !== null) return chain;
          if (col === "books.deleted_at") filters.push((r) => !r.bookHidden);
          if (col === "cards.suspended_at") filters.push((r) => !r.paused);
          if (col === "cards.lessons.hidden_at") filters.push((r) => !("lessonHidden" in r && r.lessonHidden));
          return chain;
        },
        then: (resolve: (v: { count: number; error: null }) => void) => resolve({ count: rows.filter((r) => filters.every((f) => f(r))).length, error: null }),
      };
      return { from: () => chain } as unknown as Parameters<typeof hydrateQueueCards>[0];
    };

    expect(await countDueCards(makeClient(), "user-1", NOW)).toBe(1);
    expect(await countNewCards(makeClient(), "user-1")).toBe(1);
  });
});

describe("submitSelfExplanation", () => {
  it("always supplies user_id explicitly, even though the DB trigger overwrites it -- required by the generated Insert type", async () => {
    const chain = makeChain({ data: { id: "se-1", created_at: "2026-09-08T12:00:00Z" }, error: null });
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];

    await submitSelfExplanation(client, {
      userId: "user-1",
      lessonId: "lesson-1",
      sessionId: "sess-1",
      prompt: "Put this in your own words",
      response: null,
    });

    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: "user-1", response: null })
    );
  });

  it("a skip (response: null) is a legitimate row, never penalised, never blocked -- and returns the real inserted id/created_at, never void", async () => {
    const chain = makeChain({ data: { id: "se-1", created_at: "2026-09-08T12:00:00Z" }, error: null });
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];

    await expect(
      submitSelfExplanation(client, {
        userId: "user-1",
        lessonId: "lesson-1",
        sessionId: "sess-1",
        prompt: "Put this in your own words",
        response: null,
      })
    ).resolves.toEqual({ id: "se-1", createdAt: "2026-09-08T12:00:00Z" });
  });

  it("sessionId is nullable -- an MCP-logged reflection has no app-tracked study_sessions row to attribute it to", async () => {
    const chain = makeChain({ data: { id: "se-2", created_at: "2026-09-08T12:00:00Z" }, error: null });
    const client = { from: vi.fn(() => chain) } as unknown as Parameters<typeof hydrateQueueCards>[0];

    const result = await submitSelfExplanation(client, {
      userId: "user-1",
      lessonId: "lesson-1",
      sessionId: null,
      prompt: "Reflect",
      response: "My own words",
    });

    expect(chain.insert).toHaveBeenCalledWith(expect.objectContaining({ session_id: null }));
    expect(result).toEqual({ id: "se-2", createdAt: "2026-09-08T12:00:00Z" });
  });

  // P3-03: "draft" is one of the six named study-method-modes taxonomy ids
  // (lib/self-mastery/study-methods.ts) -- recorded on study_sessions.study_methods
  // only for a real, non-skipped, session-attached submission.
  it("records 'draft' in study_sessions.study_methods on a real, session-attached submission", async () => {
    const seChain = makeChain({ data: { id: "se-3", created_at: "2026-09-08T12:00:00Z" }, error: null });
    const wsChain = makeChain({ data: { study_methods: ["retrieval"] }, error: null });
    const client = {
      from: vi.fn((table: string) => (table === "study_sessions" ? wsChain : seChain)),
    } as unknown as Parameters<typeof hydrateQueueCards>[0];

    await submitSelfExplanation(client, {
      userId: "user-1",
      lessonId: "lesson-1",
      sessionId: "sess-1",
      prompt: "Put this in your own words",
      response: "A real explanation",
    });

    expect(wsChain.update).toHaveBeenCalledWith({ study_methods: ["retrieval", "draft"] });
  });

  it("does NOT record 'draft' on a skip (response: null), even with a session attached -- a skip is not a draft", async () => {
    const seChain = makeChain({ data: { id: "se-4", created_at: "2026-09-08T12:00:00Z" }, error: null });
    const wsChain = makeChain({ data: { study_methods: [] }, error: null });
    const client = {
      from: vi.fn((table: string) => (table === "study_sessions" ? wsChain : seChain)),
    } as unknown as Parameters<typeof hydrateQueueCards>[0];

    await submitSelfExplanation(client, {
      userId: "user-1",
      lessonId: "lesson-1",
      sessionId: "sess-1",
      prompt: "Put this in your own words",
      response: null,
    });

    expect(wsChain.update).not.toHaveBeenCalled();
  });

  it("does NOT re-write study_methods when 'draft' is already recorded -- union, not append", async () => {
    const seChain = makeChain({ data: { id: "se-5", created_at: "2026-09-08T12:00:00Z" }, error: null });
    const wsChain = makeChain({ data: { study_methods: ["retrieval", "draft"] }, error: null });
    const client = {
      from: vi.fn((table: string) => (table === "study_sessions" ? wsChain : seChain)),
    } as unknown as Parameters<typeof hydrateQueueCards>[0];

    await submitSelfExplanation(client, {
      userId: "user-1",
      lessonId: "lesson-1",
      sessionId: "sess-1",
      prompt: "Put this in your own words",
      response: "Another real explanation",
    });

    expect(wsChain.update).not.toHaveBeenCalled();
  });
});

// P3-03: "recite" (Teach-Back mode) was named `status: "active"` in
// study-methods.ts with a real implementedAt citation, but nothing ever
// called recordStudyMethods with it -- evaluateTeachBack
// (lib/self-mastery/teach-back.ts) is deliberately ephemeral (no
// persistence of its own) and Teach-Back mode is deliberately standalone
// from this file's retrieval overlay (components/self-mastery/
// teach-back-panel.tsx's own header), so it never had a sessionId to
// attribute "recite" to the way submitSelfExplanation's "draft" does.
// recordTeachBackUsage is the bridge: ensures today's session exists
// (startTodaysSession -- the same idempotent resume-or-create RPC
// buildTodaysSession itself calls) and tags "recite" onto it.
describe("P3-03: recordTeachBackUsage records 'recite' via today's session", () => {
  function makeClient(opts: { rpcData: Record<string, unknown>; wsChain: ReturnType<typeof makeChain> }) {
    const rpc = vi.fn(async () => ({ data: opts.rpcData, error: null }));
    return { rpc, from: vi.fn(() => opts.wsChain) } as unknown as Parameters<typeof hydrateQueueCards>[0];
  }

  const RPC_SESSION_ROW = {
    id: "sess-teach-1",
    user_id: "user-1",
    local_date: "2026-09-18",
    started_at: "2026-09-18T12:00:00Z",
    ended_at: null,
    cards_reviewed: 0,
    new_cards_introduced: 0,
  };

  it("ensures today's session exists and records 'recite' on study_sessions.study_methods", async () => {
    const wsChain = makeChain({ data: { study_methods: ["retrieval"] }, error: null });
    const client = makeClient({ rpcData: RPC_SESSION_ROW, wsChain });

    await recordTeachBackUsage(client, "2026-09-18");

    expect((client as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc).toHaveBeenCalledWith("start_session", { p_local_date: "2026-09-18" });
    expect(wsChain.update).toHaveBeenCalledWith({ study_methods: ["retrieval", "recite"] });
  });

  it("does NOT re-write study_methods when 'recite' is already recorded -- union, not append", async () => {
    const wsChain = makeChain({ data: { study_methods: ["retrieval", "recite"] }, error: null });
    const client = makeClient({ rpcData: RPC_SESSION_ROW, wsChain });

    await recordTeachBackUsage(client, "2026-09-18");

    expect(wsChain.update).not.toHaveBeenCalled();
  });
});

describe("P3-03: buildTodaysSession records which study methods it actually used", () => {
  /**
   * A full buildTodaysSession-compatible client whose get_session_queue RPC
   * returns real, caller-supplied entries (every prior buildTodaysSession
   * fixture in this file used an empty queue, which never exercises the new
   * recordStudyMethods call at all -- these are the first that do).
   */
  function makeClient(opts: {
    entries: { cardId: string; bookId: string; queuePosition: number; reason: "due" | "new" | "warm_up" }[];
    cardsRows: { id: string; lesson_id: string; prompt_type: string; prompt: string }[];
  }) {
    const studyMethodsUpdates: { study_methods: string[] }[] = [];
    const makeTableChain = (table: string) => {
      const target: Record<string, unknown> = {
        single: async () => {
          if (table === "user_settings") {
            return { data: { session_target_minutes: 10, daily_new_limit: 10_000, ai_grading_enabled: false, desired_retention: 0.9 }, error: null };
          }
          if (table === "study_sessions") {
            return { data: { study_methods: [] }, error: null };
          }
          return { data: null, error: null };
        },
        then: (res: (v: { data: unknown[]; count: number; error: null }) => unknown) => {
          if (table === "cards") return Promise.resolve(res({ data: opts.cardsRows, count: opts.cardsRows.length, error: null }));
          return Promise.resolve(res({ data: [], count: 0, error: null }));
        },
        update: (payload: { study_methods: string[] }) => {
          if (table === "study_sessions") studyMethodsUpdates.push(payload);
          return proxy;
        },
      };
      const proxy: unknown = new Proxy(target, {
        get(t, prop) {
          if (prop in t) return (t as Record<string | symbol, unknown>)[prop];
          return () => proxy;
        },
      });
      return proxy;
    };

    const client = {
      from: vi.fn((table: string) => makeTableChain(table)),
      rpc: vi.fn(async (fn: string) => {
        if (fn === "start_session") {
          return {
            data: { id: "s1", user_id: "u1", local_date: "2026-09-14", started_at: "2026-09-14T00:00:00Z", ended_at: null, cards_reviewed: 0, new_cards_introduced: 0 },
            error: null,
          };
        }
        if (fn === "get_session_queue") {
          return {
            data: opts.entries.map((e) => ({ card_id: e.cardId, book_id: e.bookId, queue_position: e.queuePosition, reason: e.reason })),
            error: null,
          };
        }
        return { data: [], error: null };
      }),
    } as unknown as Parameters<typeof buildTodaysSession>[0];

    return { client, studyMethodsUpdates };
  }

  const run = (opts: Parameters<typeof makeClient>[0]) => {
    const { client, studyMethodsUpdates } = makeClient(opts);
    return buildTodaysSession(client, { userId: "u1", localDate: "2026-09-14", timezone: "UTC", now: new Date("2026-09-14T12:00:00Z") }).then(() => studyMethodsUpdates);
  };

  it("records only 'retrieval' for a single-book session", async () => {
    const updates = await run({
      entries: [
        { cardId: "c1", bookId: "book-a", queuePosition: 0, reason: "due" },
        { cardId: "c2", bookId: "book-a", queuePosition: 1, reason: "due" },
      ],
      cardsRows: [
        { id: "c1", lesson_id: "l1", prompt_type: "free_recall", prompt: "p1" },
        { id: "c2", lesson_id: "l2", prompt_type: "free_recall", prompt: "p2" },
      ],
    });
    expect(updates).toEqual([{ study_methods: ["retrieval"] }]);
  });

  it("records 'retrieval' AND 'interleave' when the plan spans more than one book", async () => {
    const updates = await run({
      entries: [
        { cardId: "c1", bookId: "book-a", queuePosition: 0, reason: "due" },
        { cardId: "c2", bookId: "book-b", queuePosition: 1, reason: "due" },
      ],
      cardsRows: [
        { id: "c1", lesson_id: "l1", prompt_type: "free_recall", prompt: "p1" },
        { id: "c2", lesson_id: "l2", prompt_type: "free_recall", prompt: "p2" },
      ],
    });
    expect(updates).toEqual([{ study_methods: ["retrieval", "interleave"] }]);
  });

  it("writes nothing when the queue is empty -- never fabricates a technique that didn't happen", async () => {
    const updates = await run({ entries: [], cardsRows: [] });
    expect(updates).toEqual([]);
  });
});


describe("a brand-new user's very first session", () => {
  /**
   * REGRESSION for a defect a first-run walkthrough of a brand-new account found:
   * `buildTodaysSession` ran `loadSessionSettings` and
   * `startTodaysSession` inside ONE Promise.all. `start_session` is the
   * ensure-point for the `user_settings` row (080), and `loadSessionSettings`
   * reads it with `.single()`, which throws PGRST116 on zero rows. So the
   * settings read raced the insert that creates the row — and a genuinely new
   * account loses that race every time, because its read has nothing to wait
   * for. The user's first ever session showed "Couldn't load today's session.
   * Check your connection and try again." — a message about the network, for a
   * defect that is pure ordering.
   *
   * Every existing fixture and the SEED account already have a user_settings
   * row, which is exactly why 1,841 passing tests never saw it. This test
   * asserts the ORDERING rather than the happy path: start_session must have
   * been called before the settings table is read.
   */
  it("calls start_session BEFORE reading user_settings, so the ensure-insert has happened", async () => {
    const callOrder: string[] = [];

    // One chain object that is BOTH awaitable (list reads) and has .single()
    // (the settings read). A Proxy covers every builder method without having
    // to enumerate them — enumerating is what broke the first attempt, since a
    // missed method (.lte) fails as "not a function" rather than as the
    // ordering assertion this test exists to make.
    const makeThenableChain = (table: string) => {
      const target: Record<string, unknown> = {
        single: async () => {
          callOrder.push(`read:${table}`);
          return {
            data: {
              session_target_minutes: 10,
              daily_new_limit: 5,
              ai_grading_enabled: false,
              desired_retention: 0.9,
            },
            error: null,
          };
        },
        then: (res: (v: { data: unknown[]; count: number; error: null }) => unknown) =>
          Promise.resolve(res({ data: [], count: 0, error: null })),
      };
      const proxy: unknown = new Proxy(target, {
        get(t, prop) {
          if (prop in t) return (t as Record<string | symbol, unknown>)[prop];
          return () => proxy;
        },
      });
      return proxy;
    };

    const client = {
      from: vi.fn((table: string) => makeThenableChain(table)),
      rpc: vi.fn(async (fn: string) => {
        callOrder.push(`rpc:${fn}`);
        if (fn !== "start_session") return { data: [], error: null };
        return {
          data: {
            id: "s1",
            user_id: "u1",
            local_date: "2026-09-01",
            started_at: "2026-09-01T00:00:00Z",
            ended_at: null,
            cards_reviewed: 0,
            new_cards_introduced: 0,
          },
          error: null,
        };
      }),
    } as unknown as Parameters<typeof buildTodaysSession>[0];

    await buildTodaysSession(client, {
      userId: "u1",
      localDate: "2026-09-01",
      timezone: "UTC",
      now: new Date("2026-09-01T12:00:00Z"),
    });

    const startIdx = callOrder.indexOf("rpc:start_session");
    const settingsIdx = callOrder.indexOf("read:user_settings");
    expect(startIdx, "start_session must be called").toBeGreaterThanOrEqual(0);
    expect(
      settingsIdx === -1 || startIdx < settingsIdx,
      `start_session must precede the user_settings read; got ${callOrder.join(" -> ")}`,
    ).toBe(true);
  });
});


describe("desired_retention actually reaches the scheduler", () => {
  /**
   * The test ULM's lead flagged as missing: their own fix was committed as
   * "believed-fixed, not verified" because nothing proved a NON-DEFAULT
   * retention reaches a real grade.
   *
   * This asserts behaviour, not wiring. A higher desired retention means the
   * user wants to be re-shown material sooner, so the SAME card graded the SAME
   * way must schedule a SHORTER interval at 0.95 than at 0.80. If the parameter
   * were being dropped — which it was on this path until now, defaulting to 0.9
   * regardless of the user's setting — both calls would return an identical
   * interval and this test fails.
   */
  const submitAt = async (desiredRetention: number) => {
    const rpc = vi.fn(async (_fn: string, args: Record<string, unknown>) => ({
      data: { id: "review-1", scheduled_days: (args.p_next_state as { scheduled_days?: number })?.scheduled_days },
      error: null,
    }));
    const client = { rpc } as unknown as Parameters<typeof submitCardReview>[0];
    const result = await submitCardReview(client, {
      desiredRetention,
      userId: "user-1",
      currentState: {
        stability: 10,
        difficulty: 5,
        due_at: "2026-09-01T12:00:00Z",
        reps: 3,
        lapses: 0,
        state: "review",
        last_review_at: "2026-08-22T12:00:00Z",
      } as never,
      cardId: "c1",
      sessionId: "sess-1",
      rating: 3,
      elapsedMs: 5000,
      answeredText: "a",
      aiFeedback: null,
      aiSuggestedRating: null,
      confidence: null,
      now: new Date("2026-09-01T12:00:00Z"),
    });
    return result.scheduledDays;
  };

  it("a higher desired retention schedules a SHORTER interval", async () => {
    const atLowRetention = await submitAt(0.8);
    const atHighRetention = await submitAt(0.95);
    expect(atHighRetention).toBeLessThan(atLowRetention);
  });
});

describe("buildTodaysSession: session capacity and the per-day new-card cap", () => {
  /**
   * Builds a full buildTodaysSession-compatible client. Everything defaults to an
   * empty/zero shape (SEED_MS_PER_CARD's 20s pace applies with zero review
   * history, so capacity is deterministic and computable by hand for the
   * assertions below). The get_session_queue RPC call is captured so this
   * test can assert on the ACTUAL p_limit_due/p_limit_new sent -- the one
   * observable side effect of the capacity math, since BuiltSession itself
   * doesn't expose capacity directly.
   */
  function makeSessionClient(
    sessionTargetMinutes: number,
    opts: { dailyNewLimit?: number; newIntroducedToday?: number; ranges?: unknown[][]; due?: number; waiting?: number } = {}
  ) {
    const queueCalls: { p_limit_due: number; p_limit_new: number }[] = [];
    const makeThenableChain = (table: string) => {
      const eqs: Record<string, unknown> = {};
      const target: Record<string, unknown> = {
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => {
          if (table === "user_settings") {
            return {
              // daily_new_limit is deliberately huge: totalDueCount is 0 in this
              // fixture (empty card_states), so allocateQueueLimits would otherwise
              // cap limitNew at a small daily_new_limit long before capacity itself
              // does, hiding the very capacity math these tests assert on.
              data: { session_target_minutes: sessionTargetMinutes, daily_new_limit: opts.dailyNewLimit ?? 10_000, ai_grading_enabled: false, desired_retention: 0.9 },
              error: null,
            };
          }
          return { data: null, error: null };
        },
        then: (res: (v: { data: unknown[]; count: number; error: null }) => unknown) => {
          // the two counts of waiting cards: new ones are asked for with state = 'new', due ones are not
          if (table === "card_states" && (opts.due !== undefined || opts.waiting !== undefined)) {
            return Promise.resolve(res({ data: [], count: (eqs.state === "new" ? opts.waiting : opts.due) ?? 0, error: null }));
          }
          // reviews that introduced a new card within the local day (count query: state_before = 'new').
          if (table === "reviews" && eqs.state_before === "new") {
            return Promise.resolve(res({ data: [], count: opts.newIntroducedToday ?? 0, error: null }));
          }
          // reviews (elapsed_ms history), card_states (due/new counts) -- all empty:
          // zero due, zero history, SEED_MS_PER_CARD's 20s/card pace applies.
          return Promise.resolve(res({ data: [], count: 0, error: null }));
        },
      };
      const proxy: unknown = new Proxy(target, {
        get(t, prop) {
          if (prop === "eq") {
            return (column: string, value: unknown) => {
              eqs[column] = value;
              return proxy;
            };
          }
          if ((prop === "gte" || prop === "lt") && table === "reviews") {
            return (...args: unknown[]) => {
              opts.ranges?.push([prop, ...args]);
              return proxy;
            };
          }
          if (prop in t) return (t as Record<string | symbol, unknown>)[prop];
          return () => proxy;
        },
      });
      return proxy;
    };

    const client = {
      from: vi.fn((table: string) => makeThenableChain(table)),
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        if (fn === "start_session") {
          return {
            data: { id: "s1", user_id: "u1", local_date: "2026-09-14", started_at: "2026-09-14T00:00:00Z", ended_at: null, cards_reviewed: 0, new_cards_introduced: 0 },
            error: null,
          };
        }
        if (fn === "get_session_queue") {
          queueCalls.push(args as { p_limit_due: number; p_limit_new: number });
          return { data: [], error: null };
        }
        return { data: [], error: null };
      }),
    } as unknown as Parameters<typeof buildTodaysSession>[0];

    return { client, queueCalls };
  }

  // SEED_MS_PER_CARD = 20_000ms (20s/card, zero review history). At a 10-minute
  // target: 600_000ms / 20_000ms = 30 cards. (Added in place of the exam-intensity capacity tests: it keeps
  // the capacity arithmetic itself pinned now that no multiplier is applied.)
  it("requests exactly the session-target capacity: 10 minutes at the 20s seed pace = 30 cards", async () => {
    const { client, queueCalls } = makeSessionClient(10);
    await buildTodaysSession(client, { userId: "u1", localDate: "2026-09-14", timezone: "UTC", now: new Date("2026-09-14T12:00:00Z") });
    expect(queueCalls[0]!.p_limit_due + queueCalls[0]!.p_limit_new).toBe(30);
  });

  describe("the person's fitted weights come with the session, for the screen to schedule with", () => {
    const build = (client: Parameters<typeof buildTodaysSession>[0]) => buildTodaysSession(client, { userId: "u1", localDate: "2026-09-14", timezone: "UTC", now: new Date("2026-09-14T12:00:00Z") });

    it("read for this person and handed over as they are", async () => {
      const read = vi.mocked(getUserFsrsWeights);
      read.mockClear();
      const fitted = [0.123456789, 12.345678901, 0.000123456];
      read.mockResolvedValueOnce([...fitted]);
      const { client } = makeSessionClient(10);
      expect((await build(client)).fsrsWeights).toEqual(fitted);
      expect(read).toHaveBeenCalledExactlyOnceWith(client, "u1");
    });

    it("none fitted: null, the library's own", async () => {
      expect((await build(makeSessionClient(10).client)).fsrsWeights).toBeNull();
    });

    it("a failed read fails the session, as it fails a grade on the server: never a silent fall back to other dates", async () => {
      vi.mocked(getUserFsrsWeights).mockRejectedValueOnce(new Error("weights unreadable"));
      await expect(build(makeSessionClient(10).client)).rejects.toThrow("weights unreadable");
    });
  });

  it.each([
    ["new cards waiting: 3 places are kept for them", { due: 200, waiting: 40, dailyNewLimit: 5 }, [27, 3]],
    ["no new card waiting: due cards take every place", { due: 200, waiting: 0, dailyNewLimit: 5 }, [30, 0]],
    ["today's allowance already used: due cards take every place", { due: 200, waiting: 40, dailyNewLimit: 5, newIntroducedToday: 5 }, [30, 0]],
    ["a limit of 1: one place", { due: 200, waiting: 40, dailyNewLimit: 1 }, [29, 1]],
    ["a light day is as before", { due: 4, waiting: 40, dailyNewLimit: 5 }, [4, 5]],
  ])("a heavy day, %s", async (_, opts, [due, fresh]) => {
    const { client, queueCalls } = makeSessionClient(10, opts);
    await buildTodaysSession(client, { userId: "u1", localDate: "2026-09-14", timezone: "UTC", now: new Date("2026-09-14T12:00:00Z") });
    // the new-card number sent may include room for scenario questions that still wait (level-up.ts): none do here
    expect(queueCalls[0]).toEqual({ p_limit_due: due, p_limit_new: fresh });
  });

  // The database has no CHECK on session_target_minutes and users can edit their own settings row, so only this ceiling
  // stops a stored target of 500 minutes. 20 minutes at the 20s seed pace = 60 cards; 500 must give exactly the same.
  it("a stored target of 500 minutes gets the same capacity as the 20-minute ceiling (60 cards), not 1500", async () => {
    const at20 = makeSessionClient(MAX_SESSION_MINUTES);
    await buildTodaysSession(at20.client, { userId: "u1", localDate: "2026-09-14", timezone: "UTC", now: new Date("2026-09-14T12:00:00Z") });
    const at500 = makeSessionClient(500);
    await buildTodaysSession(at500.client, { userId: "u1", localDate: "2026-09-14", timezone: "UTC", now: new Date("2026-09-14T12:00:00Z") });
    const total = (c: { p_limit_due: number; p_limit_new: number }) => c.p_limit_due + c.p_limit_new;
    expect(total(at20.queueCalls[0]!)).toBe(60);
    expect(total(at500.queueCalls[0]!)).toBe(total(at20.queueCalls[0]!));
  });

  // daily_new_limit is a per-DAY cap: start_session resumes the same local-date session, but the new-card limit used
  // to be re-requested in full every time the queue was built, so a second session the same day got 5 more.
  describe("per-day new-card cap", () => {
    const build = async (opts: { dailyNewLimit: number; newIntroducedToday: number }) => {
      const { client, queueCalls } = makeSessionClient(10, opts);
      await buildTodaysSession(client, { userId: "u1", localDate: "2026-09-14", timezone: "UTC", now: new Date("2026-09-14T12:00:00Z") });
      return queueCalls[0]!;
    };

    it("positive control: nothing introduced yet -> the whole daily limit is requested", async () => {
      expect((await build({ dailyNewLimit: 5, newIntroducedToday: 0 })).p_limit_new).toBe(5);
    });

    it("a resumed same-day session gets 0 more new cards after 5 were introduced", async () => {
      expect((await build({ dailyNewLimit: 5, newIntroducedToday: 5 })).p_limit_new).toBe(0);
    });

    it("only the remainder is requested after a partial day (3 of 5 introduced -> 2)", async () => {
      expect((await build({ dailyNewLimit: 5, newIntroducedToday: 3 })).p_limit_new).toBe(2);
    });

    it("never goes negative when more were introduced than the limit (limit lowered mid-day, or MCP-graded cards)", async () => {
      expect((await build({ dailyNewLimit: 5, newIntroducedToday: 9 })).p_limit_new).toBe(0);
    });

    it("counts only today's local day: the review-count query is bounded by the local-date window in the person's timezone", async () => {
      const ranges: unknown[][] = [];
      const { client } = makeSessionClient(10, { dailyNewLimit: 5, newIntroducedToday: 0, ranges });
      // 2026-09-14 in America/Chicago (CDT, UTC-5) is [05:00Z, next 05:00Z)
      await buildTodaysSession(client, { userId: "u1", localDate: "2026-09-14", timezone: "America/Chicago", now: new Date("2026-09-14T12:00:00Z") });
      expect(ranges).toContainEqual(["gte", "reviewed_at", "2026-09-14T05:00:00.000Z"]);
      expect(ranges).toContainEqual(["lt", "reviewed_at", "2026-09-15T05:00:00.000Z"]);
    });
  });
});
