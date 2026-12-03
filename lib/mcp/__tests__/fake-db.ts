import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * A tiny in-memory stand-in for the database, for lib/mcp/connections.ts: rows in tables, the filters it uses, and the person's row rule (a
 * person's session sees and writes only rows with their own user_id; the server's key sees all). `fail` makes one table.command answer an
 * error; `before` / `after` run around one command, which is how a renewal that happens "in between" is acted out.
 */
export type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;
export type Call = { who: string; table: string; op: string; filters: [string, string, unknown][] };

export function fakeDb(
  tables: Tables,
  who: { userId: string | null; label: string },
  hooks: { fail?: string[]; before?: (c: Call, t: Tables) => void; after?: (c: Call, t: Tables) => void; calls?: Call[] } = {},
) {
  const calls = hooks.calls ?? [];
  const client = {
    from(table: string) {
      let op = "select";
      let patch: Row = {};
      let head = false;
      let limit = Infinity;
      const filters: [string, string, unknown][] = [];
      const run = () => {
        const call: Call = { who: who.label, table, op, filters };
        calls.push(call);
        hooks.before?.(call, tables);
        if (hooks.fail?.includes(`${table}.${op}`)) {
          hooks.after?.(call, tables);
          return { data: null, error: { message: "down" }, count: null };
        }
        const mine = (r: Row) => who.userId === null || table === "mcp_oauth_clients" || r.user_id === who.userId;
        const rows = (tables[table] ??= []);
        const matches = rows.filter(
          (r) => mine(r) && filters.every(([f, c, v]) => (f === "eq" ? r[c] === v : f === "in" ? (v as unknown[]).includes(r[c]) : f === "is" ? (r[c] ?? null) === v : true)),
        );
        if (op === "update") for (const r of matches) Object.assign(r, patch);
        if (op === "delete") tables[table] = rows.filter((r) => !matches.includes(r));
        hooks.after?.(call, tables);
        const out = matches.slice(0, limit).map((r) => ({ ...r }));
        return { data: head ? null : out, error: null, count: head ? matches.length : null };
      };
      const b: Record<string, unknown> = {
        select: (_cols?: string, o?: { head?: boolean }) => {
          if (o?.head) head = true;
          return b;
        },
        update: (p: Row) => ((op = "update"), (patch = p), b),
        delete: () => ((op = "delete"), b),
        eq: (c: string, v: unknown) => (filters.push(["eq", c, v]), b),
        in: (c: string, v: unknown) => (filters.push(["in", c, v]), b),
        is: (c: string, v: unknown) => (filters.push(["is", c, v]), b),
        order: () => b,
        limit: (n: number) => ((limit = n), b),
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve().then(run).then(res, rej),
      };
      return b;
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}
