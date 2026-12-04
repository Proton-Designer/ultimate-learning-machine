import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import * as gateway from "@/lib/ai/gateway";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_IDEA_EXAMPLE_CHARS, readIdeaExample } from "../idea-example";
import { loadIdeaExamples, saveIdeaExample } from "../idea-example-store";
import { GatewayLlmProvider } from "../llm/gateway-provider";
import type { CandidateLesson } from "../llm/types";

const QUOTE = "Habits are the compound interest of self-improvement.";
const lesson: CandidateLesson = { title: "Compound habits", coreClaim: "Tiny gains accumulate into large results over time.", mechanism: "Gains build on earlier gains.", actionTemplate: "Improve one thing by 1% today.", evidenceStrength: "author_anecdote", provenanceQuote: QUOTE, pageRef: 1, sourceChunkId: "c" };
const cards = { free_recall_prompt: "What does this lesson say about small changes?", application_prompt: "You can improve one habit this week. What do you pick and why?", application_answer: "Pick a small one and repeat it daily.", why_prompt: "Why do small gains matter?" };
const EXAMPLE = "A runner adds one minute to the morning run each week.";
const ok = (content: unknown) => ({ ok: true as const, content: JSON.stringify(content), attempts: 1, keySource: "server" as const });

describe("what counts as an idea's example", () => {
  it("one finished sentence or two of the AI's own", () => {
    expect(readIdeaExample(`  ${EXAMPLE}\n`, QUOTE)).toBe(EXAMPLE);
  });
  it.each<[string, unknown]>([
    ["missing", undefined],
    ["not text", 7],
    ["empty", "  "],
    ["too long", `${"word ".repeat(100)}end.`],
    ["unfinished", "A runner adds one minute to"],
    ["another script", "跑步者每周增加一分钟。"],
    ["field names leaked", "The core_claim says so."],
    ["the book's own quote", QUOTE],
    ["part of the quote", "the compound interest of self-improvement."],
  ])("%s: none", (_name, raw) => {
    expect(readIdeaExample(raw, QUOTE)).toBeNull();
  });
  it("the limit is the database's", () => {
    expect(MAX_IDEA_EXAMPLE_CHARS).toBe(400);
    expect(readIdeaExample(`${"a".repeat(399)}.`, QUOTE)).toHaveLength(400);
    expect(readIdeaExample(`${"a".repeat(400)}.`, QUOTE)).toBeNull();
  });
});

describe("asked for in the request that writes the questions", () => {
  let chat: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    chat = vi.spyOn(gateway, "gatewayChat");
  });
  afterEach(() => vi.restoreAllMocks());
  const provider = () => new GatewayLlmProvider({} as SupabaseClient, "u");

  it("one request, the example on one card; a missing or poor one costs no second request", async () => {
    chat.mockResolvedValue(ok({ ...cards, example: EXAMPLE }));
    const made = await provider().generateCards({ lesson });
    expect(chat).toHaveBeenCalledTimes(1);
    expect(chat.mock.calls[0]![3][1]!.content).toContain('"example"');
    expect(made.flatMap((c) => (c.ideaExample ? [c.ideaExample] : []))).toEqual([EXAMPLE]);
    for (const example of [undefined, "", QUOTE]) {
      chat.mockClear().mockResolvedValue(ok({ ...cards, example }));
      const without = await provider().generateCards({ lesson });
      expect(chat).toHaveBeenCalledTimes(1);
      expect(without).toHaveLength(made.length);
      expect(without.every((c) => c.ideaExample === undefined)).toBe(true);
    }
  });
  it("several ideas in one request: each keeps its own", async () => {
    chat.mockResolvedValue(ok({ results: [{ ...cards, example: EXAMPLE }, cards] }));
    const out = await provider().generateCardsBatch([{ lesson }, { lesson }]);
    expect(chat).toHaveBeenCalledTimes(1);
    expect(out.perLesson.map((made) => made!.flatMap((c) => (c.ideaExample ? [c.ideaExample] : [])))).toEqual([[EXAMPLE], []]);
  });
});

describe("keeping and reading it", () => {
  const table = (reply: { data?: unknown; error: unknown } | Error) => {
    const calls: [string, unknown[]][] = [];
    const chain: Record<string, unknown> = { then: (done: (v: unknown) => void, fail: (e: unknown) => void) => (reply instanceof Error ? fail(reply) : done(reply)) };
    for (const name of ["select", "update", "eq", "in", "is", "not"]) chain[name] = (...args: unknown[]) => (calls.push([name, args]), chain);
    return { client: { from: () => chain } as unknown as SupabaseClient, calls };
  };
  afterEach(() => vi.restoreAllMocks());

  it("saved only where there is none yet, for that person's idea", async () => {
    const { client, calls } = table({ error: null });
    await saveIdeaExample(client, "u", "l", EXAMPLE);
    expect(calls).toEqual([["update", [{ ai_example: EXAMPLE }]], ["eq", ["id", "l"]], ["eq", ["user_id", "u"]], ["is", ["ai_example", null]]]);
  });
  it.each<[string, { error: unknown } | Error]>([["no column yet", { error: { code: "PGRST204" } }], ["another refusal", { error: { code: "23514" } }], ["no answer", new Error("offline")]])("%s: saving never fails what it is part of", async (_name, reply) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(saveIdeaExample(table(reply).client, "u", "l", EXAMPLE)).resolves.toBeUndefined();
  });
  it("read for the person's own ideas; before the column exists, or when the read fails, none is shown", async () => {
    const { client, calls } = table({ data: [{ id: "l", ai_example: EXAMPLE }], error: null });
    expect([...(await loadIdeaExamples(client, "u", "b"))]).toEqual([["l", EXAMPLE]]);
    expect(calls).toContainEqual(["eq", ["user_id", "u"]]);
    expect(calls).toContainEqual(["eq", ["book_id", "b"]]);
    for (const reply of [{ data: null, error: { code: "42703" } }, new Error("offline")]) expect((await loadIdeaExamples(table(reply).client, "u", "b")).size).toBe(0);
  });
});
