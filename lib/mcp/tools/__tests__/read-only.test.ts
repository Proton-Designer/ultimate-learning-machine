// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readTool } from "../read";
import { listCapabilitiesTool } from "../list-capabilities";
import { getDomain } from "../../registry";

/**
 * The person's own database client that a connector call gets is a signed-in session, and the database's row rules let that session
 * create its OWN token and code rows (the settings screen needs that). So the wall for a read-only token is in the code: the read tools
 * must be unable to write anything at all, whatever the arguments. Two proofs: the source never names a write call, and a client that
 * throws on anything but a select lets every read through.
 */
const WRITE_CALLS = /\.(insert|update|upsert|delete|rpc)\s*\(/;

describe("the read tools cannot write", () => {
  it.each(["../read.ts", "../list-capabilities.ts"])("%s names no write call (insert, update, upsert, delete, rpc)", (file) => {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    expect(WRITE_CALLS.test(source)).toBe(false);
  });

  function selectOnlyClient() {
    const attempts: string[] = [];
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "gte", "lte", "order"]) chain[m] = () => chain;
    chain.range = async () => ({ data: [], error: null, count: 0 });
    chain.maybeSingle = async () => ({ data: null, error: null });
    for (const m of ["insert", "update", "upsert", "delete"]) chain[m] = () => (attempts.push(m), chain);
    const from = () => chain;
    const rpc = () => (attempts.push("rpc"), Promise.resolve({ data: null, error: null }));
    return { client: { from, rpc } as unknown as SupabaseClient, attempts };
  }

  it("every entity of both domains, by list and by id, reaches the database only through select", async () => {
    const { client, attempts } = selectOnlyClient();
    for (const domain of ["self_mastery", "agent"]) {
      for (const entity of Object.keys(getDomain(domain)!.entities)) {
        const filter = entity === "source_chunk" || entity === "book_section" ? { book_id: "b" } : undefined;
        await readTool(client, "u", { domain, entity, ...(filter ? { filter } : {}) });
        await readTool(client, "u", { domain, entity, id: "x" }).catch(() => {});
      }
    }
    await listCapabilitiesTool(undefined, { userClient: client, userId: "u", now: new Date() }).catch(() => {});
    await listCapabilitiesTool("self_mastery", { userClient: client, userId: "u", now: new Date() }).catch(() => {});
    expect(attempts).toEqual([]);
  });
});
