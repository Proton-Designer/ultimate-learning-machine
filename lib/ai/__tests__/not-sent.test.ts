import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));
const chat = vi.fn();
vi.mock("@/lib/ai/client", async (original) => ({ ...(await original<object>()), chat: (...a: unknown[]) => chat(...a) }));

import { gatewayChat } from "../gateway";
import { notSent } from "../not-sent";

describe("was anything sent?", () => {
  it.each<[string, Parameters<typeof notSent>[0], boolean]>([
    ["no attempt, and neither a missing key nor the budget", { ok: false }, true],
    ["a request was made and failed", { ok: false, attempts: 1 }, false],
    ["no key", { ok: false, noKey: true }, false],
    ["the monthly budget", { ok: false, monthlyCapBlocked: true }, false],
    ["the spend record unreadable (the gateway says the budget did not stop it)", { ok: false, monthlyCapBlocked: false }, true],
    ["an answer", { ok: true, attempts: 1 }, false],
  ])("%s", (_name, reply, expected) => {
    expect(notSent(reply)).toBe(expected);
  });

  it("the real gateway, when the AI settings can't be read: nothing is sent and its reply counts as not sent", async () => {
    const query: Record<string, unknown> = {};
    for (const m of ["select", "eq"]) query[m] = () => query;
    query.maybeSingle = async () => ({ data: null, error: { message: "down" } });
    const reply = await gatewayChat({ from: () => query } as unknown as SupabaseClient, "u", "f", [{ role: "user", content: "x" }]);
    expect(chat).not.toHaveBeenCalled();
    expect(notSent(reply)).toBe(true);
  });
});
