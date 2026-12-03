import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const gatewayChat = vi.fn();
const loadAbout = vi.fn();
vi.mock("@/lib/ai/gateway", () => ({ gatewayChat: (...a: unknown[]) => gatewayChat(...a) }));
vi.mock("@/lib/self-mastery/own-context/store", () => ({ loadAbout: (...a: unknown[]) => loadAbout(...a), isTableMissing: () => false }));

import { NOT_SENT } from "@/lib/ai/not-sent";
import { rewriteScenario } from "../scenario-mine";

const LESSON = { id: "l", title: "Space it", core_claim: "Reviews apart beat cramming", mechanism: "m", action_template: "a", books: {} };
const GOOD = { scenario_prompt: "Your bakery's new hire must know forty recipes by next month. Which idea applies and what would you do?", answer: "Give them ten minutes on different days." };
const said = (o: unknown) => ({ ok: true, attempts: 1, content: JSON.stringify(o) });

function db(over: Record<string, unknown> = {}, states: unknown[] = [{ data: { state: "new" }, error: null }]) {
  const writes: { values: unknown; where: [string, unknown][] }[] = [];
  let look = 0;
  const client = {
    from: (table: string) => {
      const call = { values: undefined as unknown, where: [] as [string, unknown][] };
      let verb = "select";
      const chain: Record<string, unknown> = { then: (done: (v: unknown) => void) => done(over["save"] ?? { data: [{ id: "k" }], error: null }) };
      chain["update"] = (values: unknown) => ((verb = "update"), (call.values = values), writes.push(call), chain);
      for (const step of ["select", "order", "limit"]) chain[step] = () => chain;
      for (const step of ["eq", "is"]) chain[step] = (c: string, v: unknown) => (call.where.push([c, v]), chain);
      chain["maybeSingle"] = async () => {
        if (table === "lessons") return over["lesson"] ?? { data: LESSON, error: null };
        if (table === "cards" && verb === "select") return over["card"] ?? { data: { id: "k", suspended_at: null }, error: null };
        return states[Math.min(look++, states.length - 1)];
      };
      return chain;
    },
  };
  return { client: client as never, writes };
}
const state = (s: string) => ({ data: { state: s }, error: null });

beforeEach(() => {
  vi.clearAllMocks();
  loadAbout.mockResolvedValue({ available: true, about: { role: "runs a bakery", businesses: "", goals: "" } });
  gatewayChat.mockReset().mockResolvedValue(said(GOOD));
});

describe("one scenario question in the person's own work", () => {
  it("one request with About you, one try; only that card's words are replaced", async () => {
    const { client, writes } = db();
    expect(await rewriteScenario(client, "u", "l")).toEqual({ status: "rewritten" });
    expect(gatewayChat).toHaveBeenCalledTimes(1);
    expect(gatewayChat.mock.calls[0]![3][1].content).toContain("runs a bakery");
    expect(gatewayChat.mock.calls[0]![4]).toMatchObject({ retry: { maxAttempts: 1 } });
    expect(writes).toEqual([{ values: { prompt: GOOD.scenario_prompt, answer: `The idea: Space it. ${GOOD.answer}` }, where: [["id", "k"], ["user_id", "u"], ["suspended_at", null]] }]);
  });
  it.each<[string, () => ReturnType<typeof db>, unknown]>([
    ["no such idea", () => db({ lesson: { data: null, error: null } }), { status: "gone" }],
    ["no scenario question", () => db({ card: { data: null, error: null } }), { status: "gone" }],
    ["a paused scenario question", () => db({ card: { data: { id: "k", suspended_at: "2026-12-01T00:00:00Z" }, error: null } }), { status: "paused" }],
    ["already answered", () => db({}, [state("learning")]), { status: "answered" }],
    ["no place in review", () => db({}, [{ data: null, error: null }]), { status: "gone" }],
    ["a failed read of the idea", () => db({ lesson: { data: null, error: {} } }), { status: "failed", message: expect.stringContaining("Nothing was sent") }],
    ["a failed read of its state", () => db({}, [{ data: null, error: {} }]), { status: "failed", message: expect.stringContaining("Nothing was sent") }],
  ])("%s: nothing is sent, nothing is written", async (_n, make, result) => {
    const { client, writes } = make();
    expect(await rewriteScenario(client, "u", "l")).toEqual(result);
    expect(gatewayChat).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });
  it("About you empty, not set up or unreadable: nothing is sent", async () => {
    loadAbout.mockResolvedValueOnce({ available: true, about: { role: "", businesses: " ", goals: "" } });
    expect(await rewriteScenario(db().client, "u", "l")).toEqual({ status: "no_profile" });
    loadAbout.mockResolvedValueOnce({ available: false, about: { role: "", businesses: "", goals: "" } });
    expect(await rewriteScenario(db().client, "u", "l")).toEqual({ status: "no_profile" });
    loadAbout.mockRejectedValueOnce(new Error("x"));
    expect(await rewriteScenario(db().client, "u", "l")).toMatchObject({ status: "failed" });
    expect(gatewayChat).not.toHaveBeenCalled();
  });
  it.each([
    [{ ok: false, noKey: true }, { status: "no_key" }],
    [{ ok: false, monthlyCapBlocked: true, message: "budget" }, { status: "limit", message: "budget" }],
    [{ ok: false }, { status: "failed", message: `${NOT_SENT} The question is as it was.` }],
    [{ ok: false, attempts: 1 }, { status: "failed", message: "Your AI provider didn't answer. The question is as it was." }],
    [said({ ...GOOD, scenario_prompt: "No question mark." }), { status: "failed", message: expect.stringContaining("didn't pass the checks") }],
  ])("the AI can't be used, or its question fails the checks (%#): the question is as it was", async (reply, result) => {
    gatewayChat.mockReset().mockResolvedValue(reply);
    const { client, writes } = db();
    expect(await rewriteScenario(client, "u", "l")).toEqual(result);
    expect(writes).toEqual([]);
  });
  it("answered while the AI was writing: it keeps its words", async () => {
    const { client, writes } = db({}, [state("new"), state("learning")]);
    expect(await rewriteScenario(client, "u", "l")).toEqual({ status: "answered" });
    expect(writes).toEqual([]);
  });
  it("a save that fails, or finds nothing, is never called rewritten", async () => {
    expect(await rewriteScenario(db({ save: { data: null, error: {} } }).client, "u", "l")).toMatchObject({ status: "failed" });
    expect(await rewriteScenario(db({ save: { data: [], error: null } }).client, "u", "l")).toEqual({ status: "gone" });
  });
});
