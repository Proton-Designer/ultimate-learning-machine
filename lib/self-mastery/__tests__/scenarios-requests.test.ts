import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

// How many requests really leave for the person's AI provider: the REAL gateway, retry rules and provider adapters; only the network, the
// stored key, the saved preference and the usage log are stand-ins. The screen says "up to N requests", so that has to hold for every failure.
const pref = vi.hoisted(() => ({ provider: "deepseek" }));
vi.mock("@/lib/ai/resolve-key", async (real) => ({ ...(await real<object>()), resolveApiKeyWithSource: async () => ({ key: "not-a-real-key", source: "user" }) }));
vi.mock("@/lib/ai/preferences", async (real) => ({ ...(await real<object>()), getAiPreference: async () => ({ ok: true, preference: { provider: pref.provider, modelTier: "cheap" } }) }));
vi.mock("@/lib/ai/monthly-spend-cap", async (real) => ({ ...(await real<object>()), checkMonthlySpendCap: async () => ({ allowed: true }) }));
vi.mock("@/lib/ai/usage-log", async (real) => ({ ...(await real<object>()), recordUsage: async () => {} }));

import { MAX_PER_RUN, writeScenarios } from "../scenarios";

/** A ready book with `n` lessons that have no scenario question; nothing is ever saved in these tests. */
function database(n: number): SupabaseClient {
  const lessons = Array.from({ length: n }, (_, i) => ({ id: `l${i}`, title: `Idea ${i}`, core_claim: "Spreading study over days beats cramming.", mechanism: null, action_template: null }));
  return {
    from: (table: string) => {
      const data = table === "books" ? { id: "b1" } : table === "lessons" ? lessons : table === "user_context" ? null : [];
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "order", "limit", "range"]) chain[m] = () => chain;
      chain.maybeSingle = async () => ({ data, error: null });
      chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve);
      return chain;
    },
  } as unknown as SupabaseClient;
}

const sent: string[] = [];
let answer: () => Response | Promise<Response>;
const say = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  sent.length = 0;
  pref.provider = "deepseek";
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    sent.push(String(input instanceof Request ? input.url : input));
    return answer();
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const failures: [string, () => Response | Promise<Response>][] = [
  ["busy (429)", say(429, { error: { message: "slow down" } })],
  ["server error (500)", say(500, { error: { message: "broken" } })],
  ["unavailable (503)", say(503, { error: { message: "busy" } })],
  [
    "no connection",
    () => {
      throw new TypeError("fetch failed");
    },
  ],
  [
    "timed out",
    () => {
      throw new DOMException("aborted", "AbortError");
    },
  ],
  ["key refused (401)", say(401, { error: { message: "no" } })],
];

describe("requests that really leave for the provider", () => {
  for (const provider of ["deepseek", "openai", "anthropic", "google"]) {
    it.each(failures)(`${provider}, %s: exactly one request, and the run stops`, async (_name, reply) => {
      pref.provider = provider;
      answer = reply;
      expect(await writeScenarios(database(8), "u1", "b1")).toEqual({ status: "ran", written: 0, rejected: 0, left: 8, stopped: "unavailable" });
      expect(sent).toHaveLength(1);
    });
  }

  it.each<[string, unknown]>([
    ["an empty answer", { choices: [{ message: { content: "" }, finish_reason: "stop" }] }],
    ["an answer that cannot be used", { choices: [{ message: { content: "no" }, finish_reason: "stop" }] }],
  ])("%s: never more requests than the screen says", async (_name, body) => {
    answer = say(200, body);
    await writeScenarios(database(8), "u1", "b1");
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.length).toBeLessThanOrEqual(MAX_PER_RUN);
  });
});
