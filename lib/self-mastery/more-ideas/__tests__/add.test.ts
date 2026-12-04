import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const gatewayChat = vi.fn();
vi.mock("@/lib/ai/gateway", () => ({ gatewayChat: (...a: unknown[]) => gatewayChat(...a) }));

import { NOT_SENT } from "@/lib/ai/not-sent";
import { CARDS_TIMEOUT_MS, CHECK_TIMEOUT_MS, addIdea } from "../add";

const LESSON = { id: "l", book_id: "b", rank: null, title: "Space it", core_claim: "Reviews apart beat cramming", mechanism: "Forgetting a little makes recall stronger", action_template: "Plan tomorrow's review", evidence_strength: "single_study", provenance_quote: "q", page_ref: 3, source_chunk_id: "c" };
const CARDS = { free_recall_prompt: "What does this lesson say about planning your study?", application_prompt: "An exam is in ten days and you have one free evening. What do you do?", application_answer: "Split the evening into short sittings on different days.", why_prompt: "Why does waiting help here?" };
const said = (o: unknown) => ({ ok: true, attempts: 1, content: JSON.stringify(o) });

/** A table client that keeps what was written. `answers` are given by "table verb". */
function db(answers: Record<string, unknown> = {}) {
  const writes: { table: string; verb: string; values?: unknown; where: [string, unknown][] }[] = [];
  const client = {
    from: (table: string) => {
      const call = { table, verb: "select", values: undefined as unknown, where: [] as [string, unknown][] };
      const chain: Record<string, unknown> = {
        then: (done: (v: unknown) => void) => done(answers[`${table} ${call.verb}`] ?? { data: [], error: null, count: 1 }),
      };
      for (const verb of ["insert", "update", "delete"]) chain[verb] = (values?: unknown) => ((call.verb = verb), (call.values = values), writes.push(call), chain);
      for (const step of ["select", "not", "order", "limit", "is", "in"]) chain[step] = () => chain;
      chain["eq"] = (c: string, v: unknown) => (call.where.push([c, v]), chain);
      chain["maybeSingle"] = async () => (call.where.some(([c]) => c === "status") ? (answers["the idea"] ?? { data: LESSON, error: null }) : { data: { rank: 7 }, error: null });
      return chain;
    },
  };
  return { client: client as never, writes };
}
const fine = { "lessons update": { data: [{ id: "l" }], error: null }, "cards insert": { data: [{ id: "k1" }, { id: "k2" }], error: null }, "card_states insert": { error: null } };

beforeEach(() => {
  gatewayChat.mockReset();
  gatewayChat.mockResolvedValueOnce(said({ verdict: "SUPPORTS" })).mockResolvedValueOnce(said(CARDS));
});

describe("adding one idea", () => {
  it("two requests, one try each, together under the page's 60 s; then the idea, its cards and their places in review are written", async () => {
    const { client, writes } = db(fine);
    expect(await addIdea(client, "u", "l")).toEqual({ status: "added" });
    expect(gatewayChat).toHaveBeenCalledTimes(2);
    expect(gatewayChat.mock.calls.map((c) => c[4].retry.maxAttempts)).toEqual([1, 1]);
    expect(CHECK_TIMEOUT_MS + CARDS_TIMEOUT_MS).toBeLessThanOrEqual(40_000);
    expect(writes.map((w) => `${w.table} ${w.verb}`)).toEqual(["lessons update", "cards delete", "cards insert", "card_states insert", "books update"]);
    expect(writes[0]).toMatchObject({ values: { status: "active", rank: 8 } });
    expect(writes[0]!.where).toEqual([["id", "l"], ["user_id", "u"], ["status", "archived"]]);
    expect((writes[2]!.values as { prompt_type: string }[]).map((c) => c.prompt_type)).toContain("free_recall");
  });
  it.each(["CONTRADICTS", "UNRELATED"])("%s: rejected, no second request, no cards", async (verdict) => {
    gatewayChat.mockReset().mockResolvedValueOnce(said({ verdict }));
    const { client, writes } = db();
    expect(await addIdea(client, "u", "l")).toEqual({ status: "rejected" });
    expect(gatewayChat).toHaveBeenCalledTimes(1);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ values: { status: "rejected", rank: null }, where: [["id", "l"], ["user_id", "u"], ["status", "archived"]] });
  });
  it("an idea that isn't waiting, or can't be read: nothing is sent", async () => {
    expect(await addIdea(db({ "the idea": { data: null, error: null } }).client, "u", "l")).toEqual({ status: "gone" });
    expect(await addIdea(db({ "the idea": { data: null, error: { message: "x" } } }).client, "u", "l")).toMatchObject({ status: "failed", message: expect.stringContaining("Nothing was sent") });
    expect(gatewayChat).not.toHaveBeenCalled();
  });
  it.each([
    [{ ok: false, noKey: true }, { status: "no_key" }],
    [{ ok: false, monthlyCapBlocked: true, message: "budget" }, { status: "limit", message: "budget" }],
    [{ ok: false }, { status: "failed", message: `${NOT_SENT} The idea wasn't added.` }],
    [{ ok: false, attempts: 1 }, { status: "failed", message: "Your AI provider didn't answer. The idea wasn't added." }],
    [{ ok: true, attempts: 1, content: "no json" }, { status: "failed", message: expect.stringContaining("unreadable") }],
    [said({ verdict: "MAYBE" }), { status: "failed", message: expect.stringContaining("unreadable") }],
  ])("the first request stops it (%#): nothing is written", async (reply, result) => {
    gatewayChat.mockReset().mockResolvedValueOnce(reply);
    const { client, writes } = db();
    expect(await addIdea(client, "u", "l")).toEqual(result);
    expect(writes).toEqual([]);
  });
  it.each([
    [{ ok: false }, "the request for questions wasn't sent"],
    [{ ok: false, attempts: 1 }, "didn't answer"],
    [said({ ...CARDS, why_prompt: 3 }), "unreadable"],
  ])("the second request fails (%#): nothing is written", async (reply, words) => {
    gatewayChat.mockReset().mockResolvedValueOnce(said({ verdict: "SUPPORTS" })).mockResolvedValueOnce(reply);
    const { client, writes } = db();
    expect(await addIdea(client, "u", "l")).toMatchObject({ status: "failed", message: expect.stringContaining(words) });
    expect(writes).toEqual([]);
  });
  it.each(["Here is the result:\n", "```json\n"])("an answer with words around it is read (%#)", async (before) => {
    const around = (o: unknown) => ({ ok: true, attempts: 1, content: `${before}${JSON.stringify(o)}${before.startsWith("`") ? "\n```\nHope this helps!" : "\nLet me know if you need more."}` });
    gatewayChat.mockReset().mockResolvedValueOnce(around({ verdict: "SUPPORTS" })).mockResolvedValueOnce(around(CARDS));
    expect(await addIdea(db(fine).client, "u", "l")).toEqual({ status: "added" });
  });
  it("a bare answer followed by a sign-off is read: the request was paid for", async () => {
    const signed = (o: unknown) => ({ ok: true, attempts: 1, content: `${JSON.stringify(o)}\n\nLet me know if you need more.` });
    gatewayChat.mockReset().mockResolvedValueOnce(signed({ verdict: "SUPPORTS" })).mockResolvedValueOnce(signed(CARDS));
    expect(await addIdea(db(fine).client, "u", "l")).toEqual({ status: "added" });
  });
  it("the example asked for with the questions is kept after the idea is in; a poor one, or none, keeps the idea without it", async () => {
    for (const [example, kept] of [["A baker writes the new rule on the wall.", true], ["x".repeat(500) + ".", false], [undefined, false]] as const) {
      gatewayChat.mockReset().mockResolvedValueOnce(said({ verdict: "SUPPORTS" })).mockResolvedValueOnce(said({ ...CARDS, example }));
      const { client, writes } = db(fine);
      expect(await addIdea(client, "u", "l")).toEqual({ status: "added" });
      const saves = writes.filter((w) => (w.values as { ai_example?: string } | undefined)?.ai_example !== undefined);
      expect(saves.map((w) => w.values)).toEqual(kept ? [{ ai_example: example }] : []);
      if (kept) expect(writes.at(-1)).toBe(saves[0]);
      expect(gatewayChat).toHaveBeenCalledTimes(2);
    }
  });
  it("leftover cards of an earlier try can't be cleared: nothing new is saved and the idea goes back to waiting", async () => {
    const { client, writes } = db({ ...fine, "cards delete": { error: { message: "x" } } });
    expect(await addIdea(client, "u", "l")).toMatchObject({ status: "failed" });
    expect(writes.some((w) => w.verb === "insert")).toBe(false);
    expect(writes.at(-1)).toMatchObject({ table: "lessons", values: { status: "archived", rank: null } });
  });
  it("another press won: no cards are written", async () => {
    const { client, writes } = db({ ...fine, "lessons update": { data: [], error: null } });
    expect(await addIdea(client, "u", "l")).toEqual({ status: "gone" });
    expect(writes.map((w) => w.table)).toEqual(["lessons"]);
  });
  it("cards or their places can't be saved: the idea goes back to waiting, with its old rank", async () => {
    for (const broken of ["cards insert", "card_states insert"]) {
      gatewayChat.mockReset().mockResolvedValueOnce(said({ verdict: "SUPPORTS" })).mockResolvedValueOnce(said(CARDS));
      const { client, writes } = db({ ...fine, [broken]: { data: null, error: { message: "x" } } });
      expect(await addIdea(client, "u", "l")).toMatchObject({ status: "failed" });
      expect(writes.at(-1)).toMatchObject({ table: "lessons", verb: "update", values: { status: "archived", rank: null } });
      expect(writes.filter((w) => w.table === "cards" && w.verb === "delete")).toHaveLength(broken === "card_states insert" ? 2 : 1); // the leftovers before, the new ones after
    }
  });
});
