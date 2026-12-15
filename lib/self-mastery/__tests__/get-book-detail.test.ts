import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Covers the ingestion_jobs.updated_at lookup and its wiring into `looksStalled`, not
 * the rest of the file's behaviour (memory strength, lesson mapping),
 * which book-lesson-strength-consistency.test.ts already exercises.
 */

function makeChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "order"]) {
    chain[method] = vi.fn(() => chain);
  }
  chain.maybeSingle = vi.fn(() => chain);
  chain.returns = vi.fn(() => Promise.resolve(result));
  return chain;
}

let responses: Record<string, { data: unknown; error: unknown }>;
const fromMock = vi.fn((table: string) => makeChain(responses[table] ?? { data: null, error: null }));
const requireUserMock = vi.fn(async () => ({ supabase: { from: fromMock }, userId: "user-1" }));

vi.mock("@/lib/supabase/auth", () => ({
  requireUser: () => requireUserMock(),
}));

const BASE_BOOK = {
  id: "book-1",
  title: "Atomic Habits",
  author: null,
  progress_pct: 75,
  error_message: null,
  created_at: "2026-09-14T10:00:00.000Z",
  ready_at: null,
};

describe("getBookDetail — stalled detection", () => {
  beforeEach(() => {
    vi.resetModules();
    fromMock.mockClear();
    responses = {
      lessons: { data: [], error: null },
      cards: { data: [], error: null },
    };
  });

  it("is stalled when mid-pipeline and ingestion_jobs.updated_at is old", async () => {
    responses.books = { data: { ...BASE_BOOK, status: "processing", stage: "generating_cards" }, error: null };
    const staleUpdatedAt = new Date(Date.now() - 5 * 60 * 1000).toISOString(); // 5 min old
    responses.ingestion_jobs = { data: { updated_at: staleUpdatedAt }, error: null };

    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.looksStalled).toBe(true);
  });

  it("is NOT stalled when mid-pipeline and ingestion_jobs.updated_at is recent", async () => {
    responses.books = { data: { ...BASE_BOOK, status: "processing", stage: "generating_cards" }, error: null };
    const recentUpdatedAt = new Date(Date.now() - 30 * 1000).toISOString(); // 30s old
    responses.ingestion_jobs = { data: { updated_at: recentUpdatedAt }, error: null };

    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.looksStalled).toBe(false);
  });

  it("is NOT stalled when there is no ingestion_jobs row at all (e.g. a book that never went through the pipeline)", async () => {
    responses.books = { data: { ...BASE_BOOK, status: "processing", stage: "extracting_lessons" }, error: null };
    responses.ingestion_jobs = { data: null, error: null };

    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.looksStalled).toBe(false);
  });

  it("never queries ingestion_jobs for a ready book -- stalled is a meaningless question once it's done", async () => {
    responses.books = { data: { ...BASE_BOOK, status: "ready", stage: "done", progress_pct: 100 }, error: null };

    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.looksStalled).toBe(false);
    expect(fromMock).not.toHaveBeenCalledWith("ingestion_jobs");
  });

  it("never queries ingestion_jobs for a failed book", async () => {
    responses.books = { data: { ...BASE_BOOK, status: "failed", stage: "extracting_lessons", error_message: "boom" }, error: null };

    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.looksStalled).toBe(false);
    expect(fromMock).not.toHaveBeenCalledWith("ingestion_jobs");
  });
});

/**
 * Phase 1 #8. `sectionTitle` must be the real `book_sections.title` when
 * one genuinely exists, and null in every other case — never a guess. See
 * BookDetailLesson.sectionTitle's own header for why each null case is
 * collapsed here rather than left for the display layer to interpret.
 */
describe("getBookDetail — section provenance (Phase 1 #8)", () => {
  const LESSON_BASE = {
    title: "Use the two-minute rule",
    core_claim: null,
    mechanism: null,
    action_template: null,
    evidence_strength: null,
    provenance_quote: "quote",
    page_ref: 51,
    source_chunk_id: "chunk-1",
    rank: 0,
  };

  beforeEach(() => {
    vi.resetModules();
    fromMock.mockClear();
    responses = {
      books: { data: { ...BASE_BOOK, status: "ready", stage: "done", progress_pct: 100 }, error: null },
      cards: { data: [], error: null },
    };
  });

  it("resolves the real section title when book_sections has one", async () => {
    responses.lessons = { data: [{ ...LESSON_BASE, id: "l1", section_id: "sec-1" }], error: null };
    responses.book_sections = { data: [{ id: "sec-1", title: "Chapter 3: Systems Over Goals" }], error: null };

    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.lessons[0]?.sectionTitle).toBe("Chapter 3: Systems Over Goals");
  });

  it("is null when the lesson has no section_id — never guessed", async () => {
    responses.lessons = { data: [{ ...LESSON_BASE, id: "l1", section_id: null }], error: null };
    responses.book_sections = { data: [], error: null };

    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.lessons[0]?.sectionTitle).toBeNull();
    // No section ids to look up -- the batch query must not fire at all.
    expect(fromMock).not.toHaveBeenCalledWith("book_sections");
  });

  it("is null when the section row itself has no title", async () => {
    responses.lessons = { data: [{ ...LESSON_BASE, id: "l1", section_id: "sec-1" }], error: null };
    responses.book_sections = { data: [{ id: "sec-1", title: null }], error: null };

    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.lessons[0]?.sectionTitle).toBeNull();
  });

  it('is null for the "Full Book" sentinel — an honest "no structure found" marker, never shown as a chapter', async () => {
    responses.lessons = { data: [{ ...LESSON_BASE, id: "l1", section_id: "sec-1" }], error: null };
    responses.book_sections = { data: [{ id: "sec-1", title: "Full Book" }], error: null };

    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.lessons[0]?.sectionTitle).toBeNull();
  });

  it("resolves distinct lessons sharing one section from a single batched query", async () => {
    responses.lessons = {
      data: [
        { ...LESSON_BASE, id: "l1", section_id: "sec-1" },
        { ...LESSON_BASE, id: "l2", section_id: "sec-1" },
      ],
      error: null,
    };
    responses.book_sections = { data: [{ id: "sec-1", title: "Chapter 1: Getting Started" }], error: null };

    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.lessons.map((l) => l.sectionTitle)).toEqual(["Chapter 1: Getting Started", "Chapter 1: Getting Started"]);
    // Batched: one book_sections call for both lessons, not one per lesson.
    expect(fromMock.mock.calls.filter(([table]) => table === "book_sections")).toHaveLength(1);
  });
});

describe("getBookDetail — a long book is read in groups of 100", () => {
  const MANY = 250;
  const lesson = (i: number) => ({ id: `l${i}`, title: "t", core_claim: null, mechanism: null, action_template: null, evidence_strength: null, provenance_quote: "alpha", page_ref: null, source_chunk_id: `c${i}`, section_id: `s${i}`, rank: i });
  let asked: Record<string, number[]>;

  beforeEach(() => {
    vi.resetModules();
    asked = {};
    responses = {
      books: { data: { ...BASE_BOOK, status: "ready", stage: "done", reader_source: "text" }, error: null },
      lessons: { data: Array.from({ length: MANY }, (_, i) => lesson(i)), error: null },
      cards: { data: Array.from({ length: MANY }, (_, i) => ({ id: `k${i}`, lesson_id: `l${i}`, prompt_type: "why" })), error: null },
      card_states: { data: [], error: null },
      book_sections: { data: [], error: null },
      source_chunks: { data: [{ id: "c0", text: "[0:00] opening\n\n[1:00] alpha" }], error: null },
    };
    fromMock.mockImplementation((table: string) => {
      const chain = makeChain(responses[table] ?? { data: null, error: null });
      chain.in = vi.fn((_column: string, ids: string[]) => ((asked[table] ??= []).push(ids.length), chain));
      return chain;
    });
  });

  it.each(["paste", "url"])("a text added from a %s keeps its times too", async (source) => {
    responses.books = { data: { ...BASE_BOOK, status: "ready", stage: "done", reader_source: source }, error: null };
    const { getBookDetail } = await import("../get-book-detail");
    expect((await getBookDetail("book-1"))?.lessons[0]?.timePlace).toBe("1:00");
  });

  it("asks for 250 passages, cards' states and sections in 3 requests each", async () => {
    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(asked).toEqual({ book_sections: [100, 100, 50], card_states: [100, 100, 50], source_chunks: [100, 100, 50] });
    expect(detail?.lessons[0]?.timePlace).toBe("1:00");
    expect(detail?.lessons).toHaveLength(MANY);
  });

  it("each idea comes with its saved example, read once for the book", async () => {
    const chains = fromMock.getMockImplementation()!;
    fromMock.mockImplementation((table: string) => {
      const chain = chains(table);
      if (table === "lessons") chain.not = vi.fn(() => Promise.resolve({ data: [{ id: "l1", ai_example: "A baker writes it down." }], error: null }));
      return chain;
    });
    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.lessons.map((l) => l.aiExample).filter(Boolean)).toEqual(["A baker writes it down."]);
    expect(detail?.lessons[1]?.aiExample).toBe("A baker writes it down.");
  });

  it("shows the page without times when the passages can't be read", async () => {
    responses.source_chunks = { data: null, error: { message: "down" } };
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.lessons).toHaveLength(MANY);
    expect(detail?.lessons.every((l) => l.timePlace === null)).toBe(true);
    quiet.mockRestore();
  });

  it("still fails when the cards' states can't be read: that is the schedule", async () => {
    responses.card_states = { data: null, error: { message: "states down" } };
    const { getBookDetail } = await import("../get-book-detail");
    await expect(getBookDetail("book-1")).rejects.toMatchObject({ message: "states down" });
  });
});

describe("getBookDetail — hidden lessons (Not useful)", () => {
  const lesson = (id: string, hidden: boolean) => ({ id, title: `Lesson ${id}`, core_claim: null, mechanism: null, action_template: null, evidence_strength: null, provenance_quote: "q", page_ref: 1, source_chunk_id: null, section_id: null, rank: 0, hidden_at: hidden ? "2026-12-14T10:00:00Z" : null });
  beforeEach(() => {
    vi.resetModules();
    fromMock.mockClear();
    responses = {
      books: { data: { ...BASE_BOOK, status: "ready", stage: "done", progress_pct: 100 }, error: null },
      lessons: { data: [lesson("l1", false), lesson("l2", true)], error: null },
      cards: {
        data: [
          { id: "c1", lesson_id: "l1", prompt_type: "free_recall", suspended_at: null },
          { id: "c2", lesson_id: "l2", prompt_type: "free_recall", suspended_at: null },
        ],
        error: null,
      },
      card_states: { data: [], error: null },
    };
  });

  it("leaves a hidden lesson and its cards out of the page and lists it apart", async () => {
    const { getBookDetail } = await import("../get-book-detail");
    const detail = await getBookDetail("book-1");
    expect(detail?.lessons.map((l) => l.id)).toEqual(["l1"]);
    expect(detail?.lessons[0]?.cards.map((c) => c.cardId)).toEqual(["c1"]);
    expect(detail?.hiddenLessons).toEqual([{ id: "l2", title: "Lesson l2" }]);
  });
  it("asks for hidden_at with the lessons", async () => {
    const { getBookDetail } = await import("../get-book-detail");
    await getBookDetail("book-1");
    const lessonsChain = fromMock.mock.results[fromMock.mock.calls.findIndex((c) => c[0] === "lessons")]!.value as { select: { mock: { calls: string[][] } } };
    expect(lessonsChain.select.mock.calls[0]![0]).toContain("hidden_at");
  });
});

