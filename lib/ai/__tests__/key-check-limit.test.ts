import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { consumeKeyCheck } from "../key-check-limit";

const client = (rpc: () => Promise<unknown>) => ({ rpc }) as unknown as SupabaseClient;

describe("consumeKeyCheck", () => {
  it("allows when the database says allowed", async () => {
    expect(await consumeKeyCheck(client(async () => ({ data: { allowed: true }, error: null })))).toEqual({ allowed: true });
  });

  it("refuses with a wait time in whole minutes, rounded up, at least one", async () => {
    const wait = async (seconds: number) => consumeKeyCheck(client(async () => ({ data: { allowed: false, retry_after_seconds: seconds }, error: null })));
    expect(await wait(1)).toEqual({ allowed: false, message: "Too many key checks. Try again in about 1 minute." });
    expect(await wait(61)).toEqual({ allowed: false, message: "Too many key checks. Try again in about 2 minutes." });
    expect(await wait(600)).toEqual({ allowed: false, message: "Too many key checks. Try again in about 10 minutes." });
  });

  it("calls the database function with no caller-chosen limit", async () => {
    const rpc = vi.fn(async (..._args: unknown[]) => ({ data: { allowed: true }, error: null }));
    await consumeKeyCheck({ rpc } as unknown as SupabaseClient);
    expect(rpc).toHaveBeenCalledWith("consume_key_check");
  });

  it("fails closed on an error, an odd answer, or a throw", async () => {
    for (const bad of [{ data: null, error: { message: "missing" } }, { data: null, error: null }, { data: [true], error: null }, { data: { allowed: "yes" }, error: null }]) {
      expect((await consumeKeyCheck(client(async () => bad)))).toMatchObject({ allowed: false });
    }
    expect(await consumeKeyCheck(client(async () => { throw new Error("down"); }))).toMatchObject({ allowed: false });
  });
});
