import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { runRefreshGrant } from "../oauth";

/**
 * RPC CONTRACT: a thin, honest test of the seam the fake-database tests cannot see. The route tests run against a JS mirror of
 * public.mcp_oauth_refresh_grant; this file pins the JS caller to the REAL function as written in the first database file
 * (supabase/migrations/20261202000000_ulm_schema.sql, applied to the real project) and as generated into database.types.ts, so a
 * renamed parameter, a new outcome, or a loosened grant fails here instead of in production. The function itself is run on a real
 * database by scripts/test-connector-login.sh.
 */

const SCHEMA = fs.readFileSync(path.resolve(__dirname, "../../../supabase/migrations/20261202000000_ulm_schema.sql"), "utf8");
const MIGRATION = /CREATE FUNCTION public\.mcp_oauth_refresh_grant[\s\S]*?\n\$\$;/.exec(SCHEMA)![0];

type GrantArgs = Database["public"]["Functions"]["mcp_oauth_refresh_grant"]["Args"];

function captureArgs() {
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({ data: { outcome: "invalid" }, error: null }));
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

describe("mcp_oauth_refresh_grant contract (database file <-> runRefreshGrant)", () => {
  it("runRefreshGrant sends exactly the SQL function's parameter names, and they type-check against the generated Args", async () => {
    const sigMatch = /function public\.mcp_oauth_refresh_grant\(([\s\S]*?)\)\s*returns jsonb/i.exec(MIGRATION);
    expect(sigMatch, "function signature not found in the database file").not.toBeNull();
    const sqlParams = sigMatch![1]
      .split(",")
      .map((p) => p.trim().split(/\s+/)[0])
      .filter(Boolean)
      .sort();

    const { client, rpc } = captureArgs();
    await runRefreshGrant(client, "ulm_oauthrefresh_x", { label: "OAuth: X", expiresAt: "2026-10-15T00:00:00.000Z" });
    const [name, args] = rpc.mock.calls[0];
    expect(name).toBe("mcp_oauth_refresh_grant");
    expect(Object.keys(args).sort()).toEqual(sqlParams);

    // Compile-time half: if the generated Args drift from what we send, tsc fails on this line.
    const typed: GrantArgs = args as GrantArgs;
    expect(Object.keys(typed).sort()).toEqual(sqlParams);
    for (const v of Object.values(args)) expect(typeof v).toBe("string");
  });

  it("every outcome the SQL can return is one runRefreshGrant handles, and nothing else", async () => {
    const sqlOutcomes = [...MIGRATION.matchAll(/'outcome',\s*'([a-z_]+)'/g)].map((m) => m[1]);
    expect(new Set(sqlOutcomes)).toEqual(new Set(["invalid", "reuse", "revoked", "ok"]));

    for (const outcome of ["invalid", "reuse", "revoked"]) {
      const rpc = vi.fn(async () => ({ data: { outcome }, error: null }));
      expect((await runRefreshGrant({ rpc } as unknown as SupabaseClient, "rt", { label: "l", expiresAt: "x" })).outcome).toBe(outcome);
    }
  });

  it("the ok payload keys runRefreshGrant reads are the keys the SQL builds", () => {
    const okBlock = /'outcome', 'ok'[\s\S]*?\);/.exec(MIGRATION)![0];
    expect(okBlock).toContain("'access_token_id'");
    expect(okBlock).toContain("'scopes'");
  });

  it("the SQL error text runRefreshGrant maps to `cap` is the one the live-token-cap trigger raises", () => {
    expect(SCHEMA).toContain("raise exception 'mcp_token_cap:");
  });

  it("the function stays service_role-only and SECURITY DEFINER with an empty search_path", () => {
    // the first database file lists the server-only functions and grants execute to service_role alone
    const serverOnly = /v_server_only constant text\[\] := array\[([\s\S]*?)\];/.exec(SCHEMA)![1];
    expect(serverOnly).toContain("'mcp_oauth_refresh_grant'");
    const signedIn = /v_signed_in constant text\[\] := array\[([\s\S]*?)\];/.exec(SCHEMA)![1];
    expect(signedIn).not.toContain("mcp_oauth_refresh_grant");
    expect(SCHEMA).toMatch(/elsif r\.proname = any \(v_server_only\) then\s+execute format\('grant execute on function %s to service_role'/);
    expect(MIGRATION).toMatch(/SECURITY DEFINER/);
    expect(MIGRATION).toMatch(/SET search_path TO ''/);
    expect(MIGRATION).toMatch(/pg_advisory_xact_lock/);
  });

  it("the function does not touch scheduled actions (ULM has none)", () => {
    expect(MIGRATION).not.toMatch(/mcp_scheduled_actions/);
  });
});
